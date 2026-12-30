import moment from "moment";
import { attachedVideos } from "../../../models/contentVideos.js";
import type { ModeratedItem } from "./get_moderation_items.js";
import { hiddenPointGroup } from "../notifications/deliveryFilter.js";
import type { MediaMeta } from "../../../models/media/types.js";

const percent = (score?: number) =>
  score == null ? undefined : Math.round(score * 100) + "%";
const formatted = (date: Date | string) =>
  moment(date).format("DD/MM/YY HH:mm");
function transcript(meta?: MediaMeta | null) {
  return (
    meta?.transcript?.text ??
    (typeof meta?.text === "string" ? meta.text : undefined)
  );
}

export function moderationItem(model: ModeratedItem) {
  const post = "description" in model ? model : undefined;
  const point = "content" in model ? model : undefined;
  const type = post ? "post" : "point";
  const moderation = model.data?.moderation;
  const reports = moderation?.lastReportedBy;
  const recent = reports?.[0];
  const firstReportedDate = reports?.at(-1)?.date ?? model.created_at;
  const lastReportedAtDate = recent?.date ?? model.created_at;
  const latestContent =
    point?.PointRevisions?.at(-1)?.content ?? point?.content ?? null;
  const postTranscriptContent =
    transcript(post?.PostAudios?.[0]?.meta) ??
    post?.public_data?.transcript?.text;
  const groupName = model.Group?.name ?? null;
  return {
    id: model.id,
    created_at: model.created_at,
    formatted_date: formatted(model.created_at),
    type,
    lastReportedByEmail: recent?.userEmail || "Unknown",
    counter_flags: model.counter_flags,
    status: model.status,
    public_data: model.public_data,
    user_id: model.user_id,
    toxicityScore: percent(moderation?.toxicityScore),
    toxicityScoreRaw: moderation?.toxicityScore,
    severeToxicityScore: percent(moderation?.severeToxicityScore),
    source: recent?.source,
    lastReportedAtDate,
    firstReportedDate,
    lastReportedAtDateFormatted: formatted(lastReportedAtDate),
    firstReportedDateFormatted: formatted(firstReportedDate),
    user_email: model.User?.email,
    cover_media_type: post?.cover_media_type,
    is_post: !!post,
    is_point: !!point,
    title: model.name,
    post_id: point?.post_id,
    groupName: groupName === hiddenPointGroup ? "" : groupName,
    language: model.language,
    name: model.name,
    description: post?.description,
    moderation_data: { moderation: model.data ? moderation : null },
    postTextContent: post?.description,
    content: post ? post.name + " " + post.description : latestContent,
    pointTextContent: point ? latestContent : undefined,
    postTranscriptContent,
    postNameContent: post?.name,
    name_content: post?.name ?? "",
    transcriptContent: postTranscriptContent,
    Group: model.Group,
    PostVideos: attachedVideos(post, "PostVideos"),
    PostAudios: post?.PostAudios,
    PostHeaderImages: post?.PostHeaderImages,
    PointVideos: attachedVideos(point, "PointVideos"),
    PointAudios: point?.PointAudios,
    PointRevisions: point?.PointRevisions,
    latestContent,
  };
}
