import type { BulkStatusUpdate } from "../../../models/instances.js";
import type { BulkPost } from "../../../models/documents.js";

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

export function statusTemplate(
  post: BulkPost,
  templates: BulkStatusUpdate["templates"],
) {
  const title =
    post.selectedTemplateTitle ||
    post.selectedTemplateName ||
    post.templateName;
  if (!title || !templates) return;
  const entry = Array.isArray(templates)
    ? templates.find((item) => item.title === title)
    : templates[title];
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

function message(post: BulkPost, templates: BulkStatusUpdate["templates"]) {
  // Older saved configs use templateName/customMessage, newer clients use the title.
  const name =
    post.selectedTemplateTitle ||
    post.selectedTemplateName ||
    post.templateName;
  if (!name) return post.uniqueStatusMessage || post.customMessage || "";
  const selected = statusTemplate(post, templates);
  if (!selected) throw new Error("Unknown bulk status template");
  return selected.content;
}

export function planUpdates(update: BulkStatusUpdate) {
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
      const next = post.newOfficialStatus ?? post.changeStatusTo;
      const status =
        next == null || next === "" ? null : numeric(next, "official status");
      const destination = post.moveToGroupId
        ? numeric(post.moveToGroupId, "destination group")
        : groupId;
      const content = message(post, config.templates ?? update.templates);
      if (status !== null || content || groupId !== destination)
        plan.push({ postId, groupId, destination, status, message: content });
    }
  }
  return plan.sort((a, b) => a.postId - b.postId);
}
