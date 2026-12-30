import type { Attributes } from "../../../models/attributes.js";
import type { AttachedVideo } from "../../../models/contentVideos.js";
import { Op, type Transaction, type WhereOptions } from "sequelize";
import models from "../../../models/index.cjs";
import { completed, resultOf } from "../../../utils/callback.js";
import {
  activitiesDefaultIncludes,
  activityVisibilityIncludes,
} from "./activityIncludes.js";
import {
  defaultKeyActivities,
  feedInterval,
  nextMillisecond,
  getCommonWhereOptions,
  scope,
  type FeedOptions,
} from "./news_feeds_utils.js";

export const pageSize = 20;
function activitiesWhere(
  options: FeedOptions,
  skipBulk = false,
): WhereOptions<Attributes["AcActivity"]> {
  // Activity authors can include people other than the viewer.
  const { user_id, ...filter } = options;
  return {
    ...getCommonWhereOptions({ ...filter, dateColumn: "created_at" }),
    type: { [Op.in]: defaultKeyActivities },
    ...(skipBulk && { sub_type: null }),
  };
}

function candidateQuery(options: FeedOptions) {
  // Process a whole timestamp even when the page starts in the middle
  // of one. Only the returned page is restricted by the cursor's ID.
  const { beforeDate, beforeActivityId, afterDate, ...rest } = options;
  const where =
    beforeDate && beforeActivityId
      ? {
          [Op.and]: [
            activitiesWhere(rest),
            { created_at: { [Op.lt]: nextMillisecond(beforeDate) } },
          ],
        }
      : activitiesWhere(options);
  return {
    where,
    include: activityVisibilityIncludes(options),
    raw: true as const,
  };
}

// Probe only for the recommendation threshold. A move can still change
// this page, and an already saved page needs no transaction at all.
export function previewCandidates(options: FeedOptions, limit: number) {
  return models.AcActivity.findAll({
    ...candidateQuery(options),
    attributes: ["id"],
    limit,
  });
}

export async function feedCandidates(
  options: FeedOptions,
  transaction: Transaction,
) {
  const selection = {
    ...candidateQuery(options),
    transaction,
    attributes: ["id", "post_id", "user_id", "created_at"] as const,
    order: [
      ["created_at", "desc"],
      ["id", "desc"],
    ] as const,
  };
  const rows = await models.AcActivity.findAll({
    ...selection,
    limit: pageSize + 1,
  });
  const next = rows[pageSize];
  if (!next) return rows;
  if (next.created_at.getTime() !== rows[pageSize - 1].created_at.getTime())
    return rows.slice(0, pageSize);
  // A processed interval covers whole timestamps. Save all candidates
  // at its lower boundary so the next page can replay the remaining IDs.
  // Microseconds can put lower IDs first. Exclude the rows already read
  // instead of assuming all remaining IDs are below the last one.
  const rest = await models.AcActivity.findAll({
    ...selection,
    where: {
      [Op.and]: [
        selection.where,
        {
          created_at: feedInterval(next.created_at, next.created_at),
          id: { [Op.notIn]: rows.map((row) => row.id) },
        },
      ],
    },
  });
  return [...rows, ...rest];
}

function loadActivities(
  options: FeedOptions,
  where: WhereOptions<Attributes["AcActivity"]>,
  limit?: number,
) {
  return models.AcActivity.findAll({
    where,
    include: activitiesDefaultIncludes(options),
    order: [
      ["created_at", "desc"],
      ["id", "desc"],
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
    limit,
  });
}

export async function selectedActivities(options: FeedOptions, ids: number[]) {
  // Recheck scope in case an activity moved after selecting the page IDs.
  // The database returns activities by creation time. Preserve the saved
  // page's order by latest feed millisecond and activity ID.
  const rows = await loadActivities(options, { ...scope(options), id: ids });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export async function activitiesPage(options: FeedOptions, skipBulk = false) {
  const activities = await loadActivities(
    options,
    activitiesWhere(options, skipBulk),
    pageSize,
  );
  return activities.slice(0, pageSize);
}

export async function enrichActivities(
  activities: Awaited<ReturnType<typeof loadActivities>>,
) {
  if (!activities.length) return;
  const posts = activities.flatMap((item) => (item.Post ? [item.Post] : []));
  const points = activities.flatMap((item) => (item.Point ? [item.Point] : []));
  const [postVideos, pointVideos] = await Promise.all([
    resultOf<AttachedVideo[]>((done) =>
      models.Post.getVideosForPosts(
        posts.map((post) => post.id),
        done,
      ),
    ),
    resultOf<AttachedVideo[]>((done) =>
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
