import type { Transaction } from "sequelize";
import { groupSubscriberIds } from "../../../authorization/subscribers.js";
import type { AcActivity, Point } from "../../../models/instances.js";
import { hiddenPointGroup } from "./deliveryFilter.js";
import models from "../../../models/index.cjs";
import type { EmailJob } from "../../workers/jobTypes.js";
import type { DbId } from "../../../models/methods.js";

export type Delivery = Awaited<ReturnType<typeof loadDelivery>>;

const domainFields = ["id", "name", "default_locale", "domain_name"] as const;
const collection = ["id", "name", "default_locale", "hostname"] as const;
const groupFields = {
  attributes: ["id", "name", "access", "community_id"],
  include: [
    {
      model: models.Community,
      required: false,
      attributes: [...collection, "access"],
      include: [
        { model: models.Domain, attributes: domainFields, required: false },
      ],
    },
  ],
} as const;

type Discussion = { postId: number } | { groupId: number };
type PointLocation = Pick<Point, "post_id" | "group_id">;

// Some comments have only a point key. Standalone group news has no post.
export function pointDiscussion(
  point: PointLocation,
  fallbackGroupId?: number | null,
): Discussion | undefined {
  if (point.post_id != null) return { postId: point.post_id };
  const groupId = point.group_id ?? fallbackGroupId;
  if (groupId != null) return { groupId };
}

export function notificationTarget(
  type: string,
  activity: Pick<AcActivity, "post_id" | "group_id"> & {
    Point?: PointLocation | null;
  },
): Discussion | undefined {
  if (
    type !== "notification.post.new" &&
    type !== "notification.post.status.change" &&
    !type.startsWith("notification.point.")
  )
    return;
  if (activity.post_id != null) return { postId: activity.post_id };
  if (activity.Point) return pointDiscussion(activity.Point, activity.group_id);
}

/** Creation events can predate collection keys, and a discussion can move
 * between jobs. Resolve subscriptions, access and links from the same post. */
export async function discussionAudience(
  target: Discussion,
  transaction?: Transaction,
) {
  const group =
    "postId" in target
      ? (
          await models.Post.findByPk(target.postId, {
            attributes: ["id"],
            transaction,
            include: [{ model: models.Group, required: true, ...groupFields }],
          })
        )?.Group
      : await models.Group.findByPk(target.groupId, {
          ...groupFields,
          transaction,
        });
  if (!group) return;
  const community = group.Community;
  // Community and domain news share an unowned placeholder. Those stories
  // keep their direct subscriptions and are excluded from group mail.
  if (
    !community &&
    ("postId" in target ||
      group.community_id != null ||
      group.name !== hiddenPointGroup)
  )
    return;
  return {
    group,
    community,
    domain: community?.Domain,
    subscriberIds: (ids: number[]) =>
      community
        ? groupSubscriberIds(models, group.id, community.id, ids, transaction)
        : new Set(ids),
  };
}

export async function recipientDiscussion(
  target: Discussion,
  userId?: number | null,
) {
  if (userId == null) return;
  const audience = await discussionAudience(target);
  if (
    audience?.community &&
    (await audience.subscriberIds([userId])).has(userId)
  )
    return audience;
}

export async function loadDelivery(id: DbId) {
  const notification = await models.AcNotification.findByPk(id, {
    include: [
      {
        model: models.User,
        attributes: [
          "id",
          "notifications_settings",
          "email",
          "name",
          "default_locale",
        ],
        required: false,
      },
      {
        model: models.AcActivity,
        as: "AcActivities",
        required: true,
        through: { attributes: [] },
        include: [
          { model: models.Domain, attributes: domainFields, required: false },
          {
            model: models.Community,
            attributes: collection,
            required: false,
            include: [
              {
                model: models.Domain,
                attributes: domainFields,
                required: false,
              },
            ],
          },
          { model: models.Group, required: false, ...groupFields },
          { model: models.Post.unscoped(), required: false },
          { model: models.PostStatusChange, required: false },
          {
            model: models.Point.unscoped(),
            required: false,
            include: [
              {
                model: models.Post,
                attributes: ["id", "status", "deleted"],
                required: false,
              },
              {
                model: models.Community,
                attributes: ["id", "name"],
                required: false,
              },
              {
                model: models.Group,
                attributes: ["id", "name"],
                required: false,
              },
              {
                model: models.Domain,
                attributes: ["id", "name"],
                required: false,
              },
              {
                model: models.User,
                attributes: ["id", "name"],
                required: false,
              },
            ],
          },
        ],
      },
    ],
    order: [
      [{ model: models.AcActivity, as: "AcActivities" }, "created_at", "desc"],
      [{ model: models.AcActivity, as: "AcActivities" }, "id", "desc"],
    ],
  });
  const activity = notification?.AcActivities?.[0];
  if (!notification || !activity) throw new Error("Notification not found");
  const group = activity.Group;
  const community = activity.Community ?? group?.Community;
  const domain =
    activity.Domain ?? community?.Domain ?? group?.Community?.Domain;
  const user = notification.User;
  if (
    !user &&
    (notification.type !== "notification.user.invite" ||
      !activity.object?.email)
  )
    throw new Error("User not found");
  return { notification, activity, user, group, community, domain };
}

export function text(value: unknown) {
  return typeof value === "string" ? value : undefined;
}

export function address({ user, domain, community, activity }: Delivery) {
  const email = text(activity.object?.email);
  return {
    user: user
      ? {
          id: user.id,
          email: user.email,
          name: user.name,
          default_locale: user.default_locale,
        }
      : { id: null, email, name: email },
    domain: domain
      ? {
          id: domain.id,
          name: domain.name,
          domain_name: domain.domain_name,
          default_locale: domain.default_locale,
        }
      : undefined,
    community: community
      ? {
          id: community.id,
          name: community.name,
          hostname: community.hostname,
          default_locale: community.default_locale,
        }
      : undefined,
  };
}

export function content({
  activity,
}: Delivery): Pick<EmailJob, "post" | "point" | "activity"> {
  const { Post: post, Point: point } = activity;
  return {
    post: post
      ? {
          id: post.id,
          user_id: post.user_id,
          name: post.name,
          description: post.description,
        }
      : null,
    point: point
      ? {
          id: point.id,
          content: point.content,
          Post: point.Post ? { id: point.Post.id } : undefined,
          User: point.User,
          Community: point.Community,
          Group: point.Group,
          Domain: point.Domain,
        }
      : null,
    activity: { id: activity.id, type: activity.type },
  };
}
