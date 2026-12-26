import { Op, type IncludeOptions } from "sequelize";
import type { AcActivity, User } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import { completed } from "../../../utils/callback.js";

type Preference =
  | "my_posts"
  | "my_points"
  | "my_posts_endorsements"
  | "my_points_endorsements"
  | "all_group"
  | "all_community";
export function subscribed(setting: Preference): IncludeOptions {
  return {
    model: models.User,
    attributes: ["id", "notifications_settings", "email"],
    required: true,
    where: { [`notifications_settings.${setting}.method`]: { [Op.gt]: 0 } },
  };
}

export class Recipients {
  private readonly seen = new Set<number>();
  constructor(
    private readonly activity: AcActivity,
    private readonly type: string,
  ) {}
  async add(
    users: (User | null | undefined)[],
    setting: Preference | "priority",
  ) {
    for (const user of users) {
      if (!user || this.seen.has(user.id)) continue;
      await completed((done) =>
        models.AcNotification.createNotificationFromActivity(
          user,
          this.activity,
          this.type,
          setting,
          50,
          done,
        ),
      );
      this.seen.add(user.id);
    }
  }

  async addMembers() {
    if (this.activity.Community) {
      const community = await models.Community.findByPk(
        this.activity.Community.id,
        {
          attributes: ["id"],
          include: [
            {
              ...subscribed("all_community"),
              as: "CommunityUsers",
              through: { attributes: [] },
            },
          ],
        },
      );
      await this.add(community?.CommunityUsers ?? [], "all_community");
    }
    if (this.activity.Group) {
      const group = await models.Group.findByPk(this.activity.Group.id, {
        attributes: ["id"],
        include: [
          {
            ...subscribed("all_group"),
            as: "GroupUsers",
            through: { attributes: [] },
          },
        ],
      });
      await this.add(group?.GroupUsers ?? [], "all_group");
    }
  }
}

/** Combine votes within the same six-hour window for one author and item. */
export async function groupVotes(
  activity: AcActivity,
  user: User,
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
