import { Op, type WhereOptions } from "sequelize";
import models from "../../../models/index.cjs";
import type { AcActivity, Video } from "../../../models/instances.js";
import { completed, resultOf } from "../../../utils/callback.js";
import { activitiesDefaultIncludes } from "./activityIncludes.js";
import {
  defaultKeyActivities,
  getCommonWhereOptions,
  type FeedOptions,
} from "./news_feeds_utils.js";

export const pageSize = 20;
function activitiesWhere(options: FeedOptions, skipBulk = false): WhereOptions {
  // Activity authors can include people other than the viewer.
  const { user_id, ...filter } = options;
  return {
    ...getCommonWhereOptions({ ...filter, dateColumn: "created_at" }),
    type: { [Op.in]: defaultKeyActivities },
    ...(skipBulk && { sub_type: null }),
  };
}

export async function activitiesPage(options: FeedOptions, skipBulk = false) {
  const activities = await models.AcActivity.findAll({
    where: activitiesWhere(options, skipBulk),
    include: activitiesDefaultIncludes(options),
    order: [
      ["created_at", "desc"],
      [
        models.User,
        { model: models.Image, as: "UserProfileImages" },
        "created_at",
        "asc",
      ],
      [
        models.Post,
        { model: models.Image, as: "PostHeaderImages" },
        "created_at",
        "asc",
      ],
      [
        models.Group,
        { model: models.Image, as: "GroupLogoImages" },
        "created_at",
        "asc",
      ],
    ],
    limit: pageSize,
  });
  return activities.slice(0, pageSize);
}

export async function enrichActivities(activities: AcActivity[]) {
  if (!activities.length) return;
  const posts = activities.flatMap((item) => (item.Post ? [item.Post] : []));
  const points = activities.flatMap((item) => (item.Point ? [item.Point] : []));
  const [postVideos, pointVideos] = await Promise.all([
    resultOf<Video[]>((done) =>
      models.Post.getVideosForPosts(
        posts.map((post) => post.id),
        done,
      ),
    ),
    resultOf<Video[]>((done) =>
      models.Point.getVideosForPoints(
        points.map((point) => point.id),
        done,
      ),
    ),
    completed((done) =>
      models.Point.setOrganizationUsersForPoints(points, done),
    ),
    completed((done) => models.Post.setOrganizationUsersForPosts(posts, done)),
    completed((done) =>
      models.AcActivity.setOrganizationUsersForActivities(activities, done),
    ),
  ]);
  if (postVideos?.length)
    models.Post.addVideosToAllActivityPosts(activities, postVideos);
  if (pointVideos?.length)
    models.Point.addVideosToAllActivityPoints(activities, pointVideos);
}
