import type { BulkStatusUpdate } from "../../../models/instances.js";
import type { BulkPost, BulkTemplates } from "../../../models/documents.js";

type BulkUpdate = Pick<BulkStatusUpdate, "config" | "templates">;

export interface PlannedChange {
  postId: number;
  groupId: number;
  destination: number;
  status: number | null;
  message: string;
}

function numeric(value: unknown, field: string) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    String(value).trim() === "" ||
    !Number.isSafeInteger(Number(value))
  )
    throw new Error("Invalid " + field);
  return Number(value);
}

export function plannedStatus(post: BulkPost) {
  const next = post.newOfficialStatus ?? post.changeStatusTo;
  return next == null || next === "" ? null : numeric(next, "official status");
}

function templateByTitle(
  templates: BulkTemplates | null | undefined,
  title: string,
) {
  if (Array.isArray(templates))
    return templates.find((item) => item?.title === title);
  if (templates && Object.hasOwn(templates, title)) return templates[title];
}

/** The worker and manual announcements must use the same text and silent
 * flag. Look up the title in the config first, then the separate store. */
export function statusMessage(post: BulkPost, update: BulkUpdate) {
  const title =
    post.selectedTemplateTitle ||
    post.selectedTemplateName ||
    post.templateName;
  if (!title)
    return {
      content: post.uniqueStatusMessage || post.customMessage || "",
      silentMode: false,
    };
  const entry =
    templateByTitle(update.config?.templates, title) ??
    templateByTitle(update.templates, title);
  if (
    entry &&
    typeof entry === "object" &&
    "content" in entry &&
    typeof entry.content === "string"
  ) {
    return {
      content: entry.content,
      silentMode: "silentMode" in entry && entry.silentMode === true,
    };
  }
}

export function planUpdates(update: BulkUpdate) {
  const config = update.config;
  if (!Array.isArray(config?.groups))
    throw new Error("Invalid bulk status configuration");
  const plan: PlannedChange[] = [];
  const seen = new Set<number>();
  for (const group of config.groups) {
    if (!Array.isArray(group.posts)) throw new Error("Invalid post list");
    const groupId = numeric(group.id, "source group");
    for (const post of group.posts) {
      const postId = numeric(post.id, "post");
      if (seen.has(postId))
        throw new Error("Repeated post in bulk status update");
      seen.add(postId);
      const status = plannedStatus(post);
      const destination = post.moveToGroupId
        ? numeric(post.moveToGroupId, "destination group")
        : groupId;
      const message = statusMessage(post, update);
      if (!message) throw new Error("Unknown bulk status template");
      if (status !== null || message.content || groupId !== destination)
        plan.push({
          postId,
          groupId,
          destination,
          status,
          message: message.content,
        });
    }
  }
  return plan.sort((a, b) => a.postId - b.postId);
}
