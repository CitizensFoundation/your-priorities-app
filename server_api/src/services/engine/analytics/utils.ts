import models from "../../../models/index.cjs";
import type { Image } from "../../../models/instances.js";
import type { AnalyticsRow } from "./manager.js";
import { lastImageUrl } from "../../../models/imageAssociations.js";

type Domain = AnalyticsRow<"domains">;
type Community = AnalyticsRow<"communities">;
type Group = AnalyticsRow<"groups">;
type Post = AnalyticsRow<"posts">;
type Point = AnalyticsRow<"points">;

export function domainData(row: Domain) {
  return {
    name: row.name,
    description: row.description,
    language: row.default_locale,
    created_at: row.created_at,
    updated_at: row.updated_at,
    status: row.deleted ? "deleted" : "published",
  };
}

export function communityData(row: Community) {
  if (!row.Domain) throw new Error("Analytics community requires a domain");
  return {
    name: row.name,
    description: row.description,
    language: row.default_locale || row.Domain.default_locale,
    domain_id: row.Domain.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    status: row.deleted ? "deleted" : "published",
  };
}

export function groupData(row: Group) {
  if (!row.Community?.Domain)
    throw new Error("Analytics group requires a community and domain");
  return {
    name: row.name,
    objectives: row.objectives,
    language:
      row.Community.default_locale || row.Community.Domain.default_locale,
    community_id: row.Community.id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    status: row.deleted ? "deleted" : "published",
  };
}

function first(images?: Pick<Image, "formats">[]) {
  return lastImageUrl(images?.slice(0, 1), 0);
}

function media(post: Post) {
  const video =
    post.cover_media_type === "video" ? post.PostVideos?.[0] : undefined;
  const audio =
    post.cover_media_type === "audio" ? post.PostAudios?.[0] : undefined;
  let imageUrl =
    post.cover_media_type === "image"
      ? lastImageUrl(post.PostHeaderImages, 0)
      : undefined;
  if (video) {
    const index = Number(video.public_meta?.selectedVideoFrameIndex ?? 0);
    imageUrl =
      index === -2
        ? lastImageUrl(post.PostHeaderImages, 0)
        : first(
            video.VideoImages?.slice(
              index >= 0 && index < video.VideoImages.length ? index : 0,
            ),
          );
  }
  return {
    imageUrl:
      imageUrl ||
      first(post.Group?.GroupLogoImages) ||
      first(post.Group?.Community?.CommunityLogoImages) ||
      null,
    videoUrl: video?.formats?.[0],
    audioUrl: audio?.formats?.[0],
  };
}

function description(post: Post) {
  let content = post.description || post.Points?.[0]?.content || "";
  const data = post.public_data;
  if (data?.structuredAnswersJson) {
    for (const answer of data.structuredAnswersJson)
      if (answer?.value) content += " " + String(answer.value).trim();
  } else if (data?.structuredAnswers)
    content = data.structuredAnswers.split("%!#x").join(" ");
  return content;
}

function text(id: number | null) {
  return id ? String(id) : undefined;
}

function parentData(post: Post | NonNullable<Point["Post"]>, point?: Point) {
  const group = post.Group;
  const parent = group?.Community;
  if (!group || !parent?.Domain) throw new Error("Missing analytics parent");
  const communityAccess =
    group.access === models.Group.ACCESS_PUBLIC ||
    group.access === models.Group.ACCESS_OPEN_TO_COMMUNITY;
  return {
    category_id: text(post.category_id),
    domain_id: text(parent.Domain.id),
    community_id: text(parent.id),
    group_id: text(group.id),
    communityAccess,
    publicAccess:
      communityAccess && parent.access === models.Community.ACCESS_PUBLIC,
    language: [
      point?.language,
      post.language,
      parent.default_locale,
      parent.Domain.default_locale,
    ].find((locale) => locale && locale !== "??"),
  };
}

export function postData(post: Post) {
  return {
    ...parentData(post),
    ...media(post),
    user_id: text(post.user_id),
    description: description(post),
    counter_endorsements_up: post.counter_endorsements_up,
    counter_endorsements_down: post.counter_endorsements_down,
    counter_points: post.counter_points,
    counter_flags: post.counter_flags,
    created_at: post.created_at,
    updated_at: post.updated_at,
    name: post.name,
    status: post.deleted ? "deleted" : post.status,
    official_status: text(post.official_status),
    date: post.created_at.toISOString(),
  };
}

export function pointData(point: Point) {
  const post = point.Post;
  if (!post) throw new Error("Analytics point requires a post");
  return {
    ...parentData(post, point),
    post_id: text(post.id),
    user_id: text(point.user_id),
    content: point.PointRevisions?.at(-1)?.content ?? point.content,
    counter_quality_up: point.counter_quality_up,
    counter_quality_down: point.counter_quality_down,
    counter_flags: point.counter_flags,
    name: point.name,
    value: point.value,
    videoUrl: point.PointVideos?.[0]?.formats?.[0],
    audioUrl: point.PointAudios?.[0]?.formats?.[0],
    status: point.deleted ? "deleted" : point.status,
    post_status: post.deleted ? "deleted" : post.status,
    post_official_status: text(post.official_status),
    date: point.created_at.toISOString(),
  };
}
