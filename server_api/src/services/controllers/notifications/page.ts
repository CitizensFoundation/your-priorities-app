import { Op } from "sequelize";
import type { Request } from "express";
import type { ModelRegistry } from "../../../models/types.js";
import { completed } from "../../../utils/callback.js";
import {
  dateOptions,
  getCommonWhereDateOptions,
} from "../../engine/news_feeds/news_feeds_utils.js";

export function unviewed(models: ModelRegistry, user_id: number) {
  return models.AcNotification.count({ where: { viewed: false, user_id } });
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
  // Apply the page size before including the many activities on a notification.
  const page = await models.AcNotification.findAll({
    where,
    attributes: ["id"],
    order: [["updated_at", "desc"]],
    limit: 20,
  });
  const activity = { model: models.AcActivity, as: "AcActivities" };
  const profile = { model: models.Image, as: "UserProfileImages" };
  const notifications = await models.AcNotification.findAll({
    where: { user_id, id: { [Op.in]: page.map((item) => item.id) } },
    attributes: ["id", "type", "created_at", "updated_at", "viewed"],
    order: [
      ["updated_at", "desc"],
      [activity, "created_at", "desc"],
      [activity, models.User, profile, "created_at", "asc"],
    ],
    include: [
      {
        ...activity,
        required: true,
        attributes: ["id", "type"],
        include: [
          {
            model: models.Post,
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
            model: models.Point,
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
