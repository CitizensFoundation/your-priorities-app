import { Op, type Transaction, type WhereOptions } from "sequelize";
import { discussionAudience, notificationTarget } from "./delivery.js";
import type { Attributes } from "../../../models/attributes.js";
import type { AcActivity, User } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import { completed } from "../../../utils/callback.js";
import { isImmediateEmail } from "./deliveryFilter.js";

type Subscriber = Pick<User, "id" | "last_login_at"> &
  Partial<Pick<User, "notifications_settings">>;

type Preference =
  | "my_posts"
  | "my_points"
  | "my_posts_endorsements"
  | "my_points_endorsements"
  | "all_group"
  | "all_community";
export function subscribed(setting: Preference) {
  const where: WhereOptions<Attributes["User"]> = {
    [`notifications_settings.${setting}.method`]: { [Op.gt]: 0 },
  };
  return {
    model: models.User,
    attributes: [
      "id",
      "notifications_settings",
      "email",
      "last_login_at",
    ] as const,
    required: true,
    where,
  };
}

export class Recipients {
  private readonly selected = new Map<
    number,
    {
      last_login_at: User["last_login_at"];
      setting: Preference | "priority";
      immediate: boolean;
    }
  >();
  constructor(
    private readonly activity: AcActivity,
    private readonly type: string,
  ) {}
  add(
    users: (Subscriber | null | undefined)[],
    setting: Preference | "priority",
  ) {
    for (const user of users) {
      if (!user) continue;
      const prior = this.selected.get(user.id);
      if (prior?.immediate) continue;
      const immediate =
        setting === "priority" ||
        isImmediateEmail(user.notifications_settings?.[setting]);
      // Preserve the first subscription on ties, including browser-only users.
      if (!prior || immediate)
        this.selected.set(user.id, {
          last_login_at: user.last_login_at,
          setting,
          immediate,
        });
    }
  }

  async notify({
    includeMembers,
    transaction,
  }: { includeMembers?: boolean; transaction?: Transaction } = {}) {
    const target = notificationTarget(this.type, this.activity);
    const audience = target && (await discussionAudience(target, transaction));
    if (!audience && (target || this.type.startsWith("notification.post.")))
      return;
    if (includeMembers)
      await this.addMembers(
        audience?.community
          ? { group_id: audience.group.id, community_id: audience.community.id }
          : this.activity,
        transaction,
      );
    const allowed = await audience?.subscriberIds([...this.selected.keys()]);
    for (const [id, { last_login_at, setting }] of this.selected) {
      if (allowed && !allowed.has(id)) continue;
      await completed((done) =>
        models.AcNotification.createNotificationFromActivity(
          { id, last_login_at },
          this.activity,
          this.type,
          setting,
          50,
          done,
          transaction,
        ),
      );
    }
  }

  private async addMembers(
    { group_id, community_id }: Pick<AcActivity, "group_id" | "community_id">,
    transaction?: Transaction,
  ) {
    if (community_id) {
      const community = await models.Community.findByPk(community_id, {
        transaction,
        attributes: ["id"],
        include: [
          {
            ...subscribed("all_community"),
            as: "CommunityUsers",
            through: { attributes: [] },
          },
        ],
      });
      this.add(community?.CommunityUsers ?? [], "all_community");
    }
    if (group_id) {
      const group = await models.Group.findByPk(group_id, {
        transaction,
        attributes: ["id"],
        include: [
          {
            ...subscribed("all_group"),
            as: "GroupUsers",
            through: { attributes: [] },
          },
        ],
      });
      this.add(group?.GroupUsers ?? [], "all_group");
    }
  }
}

/** Combine votes within the same six-hour window for one author and item. */
export async function groupVotes(
  activity: AcActivity,
  user: Subscriber,
  kind: "post" | "point",
) {
  const type =
    kind === "post"
      ? "notification.post.endorsement"
      : "notification.point.quality";
  const item =
    kind === "post"
      ? { post_id: activity.post_id }
      : { point_id: activity.point_id };
  const now = Date.now();
  const rows = await models.AcNotification.findAll({
    where: {
      user_id: user.id,
      type,
      created_at: {
        [Op.lte]: new Date(now),
        [Op.gt]: new Date(now - models.AcNotification.ENDORSEMENT_GROUPING_TTL),
      },
    },
    order: [
      ["created_at", "desc"],
      ["id", "desc"],
    ],
    include: [
      {
        model: models.AcActivity,
        as: "AcActivities",
        attributes: ["id", "user_id", "type"],
        required: true,
        where: item,
        through: { attributes: [] },
      },
    ],
  });
  const repeated = rows.find((row) =>
    row.AcActivities?.some(
      (a) => a.user_id === activity.user_id && a.type === activity.type,
    ),
  );
  if (repeated) {
    repeated.changed("updated_at", true);
    await repeated.save();
    return;
  }
  const latest = rows[0];
  if (latest) {
    await latest.addAcActivity(activity);
    await completed((done) =>
      models.AcNotification.processNotification(latest, user, activity, done),
    );
    return;
  }
  const setting =
    kind === "post" ? "my_posts_endorsements" : "my_points_endorsements";
  await completed((done) =>
    models.AcNotification.createNotificationFromActivity(
      user,
      activity,
      type,
      setting,
      50,
      done,
    ),
  );
}
