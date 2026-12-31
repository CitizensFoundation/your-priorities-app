import { Op } from "sequelize";
import type { Request } from "express";
import type { ModelRegistry } from "../../../models/types.js";
import { notificationActivityAccess } from "../../../authorization/subscribers.js";
import { completed } from "../../../utils/callback.js";
import {
  dateOptions,
  getCommonWhereDateOptions,
} from "../../engine/news_feeds/news_feeds_utils.js";

function visibleActivities(models: ModelRegistry) {
  return {
    model: models.AcActivity,
    as: "AcActivities" as const,
    required: true,
    attributes: [] as const,
    through: { attributes: [] },
    where: notificationActivityAccess(models),
  };
}

export function unviewed(models: ModelRegistry, user_id: number) {
  return models.AcNotification.count({
    where: { viewed: false, user_id },
    include: [visibleActivities(models)],
    distinct: true,
    col: "id",
  });
}

export async function notificationPage(
  models: ModelRegistry,
  user_id: number,
  query: Request["query"],
) {
  const where = {
    user_id,
    ...getCommonWhereDateOptions({
      ...dateOptions(query),
      dateColumn: "updated_at",
    }),
  };
  // Count each visible notification once before applying the page limit.
  // Check again in the content query in case the discussion has moved.
  const order = [
    ["updated_at", "desc"],
    ["id", "desc"],
  ] as const;
  const page = await models.AcNotification.findAll({
    where,
    attributes: ["id"],
    include: [visibleActivities(models)],
    subQuery: false,
    raw: true,
    group: ["AcNotification.id"],
    order,
    limit: 20,
  });
  const activity = { model: models.AcActivity, as: "AcActivities" as const };
  const profile = { model: models.Image, as: "UserProfileImages" as const };
  const notifications = await models.AcNotification.findAll({
    where: { user_id, id: { [Op.in]: page.map((item) => item.id) } },
    attributes: ["id", "type", "created_at", "updated_at", "viewed"],
    order: [
      ...order,
      [activity, "created_at", "desc"],
      [activity, models.User, profile, "created_at", "asc"],
    ],
    include: [
      {
        ...visibleActivities(models),
        attributes: ["id", "type"],
        // The activity predicate enforces publication for ordinary notices
        // and allows current reviewers to see the reported content.
        include: [
          {
            model: models.Post.unscoped(),
            where: { deleted: false },
            required: false,
            attributes: ["id", "name", "user_id"],
          },
          {
            model: models.User,
            required: false,
            attributes: [
              "id",
              "name",
              "facebook_id",
              "twitter_id",
              "google_id",
              "github_id",
            ],
            include: [
              { ...profile, required: false, attributes: ["id", "formats"] },
            ],
          },
          {
            model: models.Community,
            required: false,
            attributes: ["id", "name"],
          },
          { model: models.Group, required: false, attributes: ["id", "name"] },
          {
            model: models.Point.unscoped(),
            where: { deleted: false },
            required: false,
            attributes: ["id", "value", "content"],
          },
        ],
      },
    ],
  });
  const activities = notifications.flatMap((item) => item.AcActivities ?? []);
  await completed((done) =>
    models.AcActivity.setOrganizationUsersForActivities(activities, done),
  );
  return {
    notifications,
    unViewedCount: await unviewed(models, user_id),
    oldestProcessedNotificationAt: notifications.at(-1)?.created_at ?? null,
  };
}
