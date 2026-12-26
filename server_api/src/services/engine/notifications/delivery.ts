import models from "../../../models/index.cjs";
import type {
  AcActivity,
  AcNotification,
  User,
  Group,
  Domain,
  Community,
} from "../../../models/instances.js";
import type { EmailJob } from "../../workers/jobTypes.js";
import type { DbId } from "../../../models/methods.js";

export interface Delivery {
  notification: AcNotification;
  activity: AcActivity;
  domain?: Domain | null;
  community?: Community | null;
  group?: Group | null;
  user?: User | null;
}

const domainFields = ["id", "name", "default_locale", "domain_name"];
const collection = ["id", "name", "default_locale", "hostname"];

export async function loadDelivery(id: DbId): Promise<Delivery> {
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
          {
            model: models.Group,
            attributes: ["id", "name"],
            required: false,
            include: [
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
            ],
          },
          { model: models.Post.unscoped(), required: false },
          { model: models.PostStatusChange, required: false },
          {
            model: models.Point.unscoped(),
            required: false,
            include: [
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
          User: point.User,
          Community: point.Community,
          Group: point.Group,
          Domain: point.Domain,
        }
      : null,
    activity: { id: activity.id, type: activity.type },
  };
}
