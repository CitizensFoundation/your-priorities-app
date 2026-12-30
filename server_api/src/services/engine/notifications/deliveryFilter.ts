import type { Point, Post } from "../../../models/instances.js";
import type { EmailJob } from "../../workers/jobTypes.js";

interface Dependencies {
  redis: {
    get(key: string): Promise<string | null>;
    setEx(key: string, seconds: number, value: string): Promise<unknown>;
  };
  send(job: EmailJob): void | Promise<void>;
  warn(message: string, details: { err: unknown; userId: number | null }): void;
}

export const hiddenPointGroup = "hidden_public_group_for_domain_level_points";

// Reports load hidden content. Ordinary subscribers must pass this check
// both when recipients are selected and when the email job is built.
type Publication = Pick<Point | Post, "status" | "deleted">;
export function isPublished<T extends Publication>(
  content?: T | null,
): content is T & { status: "published"; deleted: false } {
  return content?.status === "published" && content.deleted === false;
}

export function canNotifyPoint(activity: {
  Point?:
    | (Pick<Point, "status" | "deleted" | "post_id"> & {
        Post?: Publication | null;
      })
    | null;
  post_id: number | null;
  Post?: Publication | null;
}) {
  const point = activity.Point;
  if (!isPublished(point)) return false;
  if (activity.post_id != null)
    return (
      isPublished(activity.Post) &&
      (point.post_id == null || point.post_id === activity.post_id)
    );
  // Older activities link only to the point. A standalone story needs no post.
  return point.post_id == null || isPublished(point.Post);
}

export function isImmediateEmail(
  setting: AcNotificationSettingsDataItem | undefined,
) {
  return setting?.method === 2 && setting.frequency === 0;
}

/** Only immediate delivery is active. The scheduled digest producer remains disabled. */
export async function filterNotificationForDelivery(
  job: EmailJob,
  setting: AcNotificationSettingsDataItem | undefined,
  admin: () => Promise<boolean>,
  { redis, send, warn }: Dependencies,
) {
  const { email, id: userId } = job.user;
  if (
    !isImmediateEmail(setting) ||
    !email ||
    email.indexOf("@") <= 0 ||
    email.includes("_anonymous@citizens.is")
  )
    return;
  if (job.point?.Group?.name === hiddenPointGroup) return;
  const key = "uelim_V1_" + userId;
  if (job.template === "point_activity") {
    if (!job.group) return;
    if (!(await admin())) {
      try {
        if (await redis.get(key)) return;
      } catch (err) {
        warn("Redis suppression lookup failed, continuing delivery", {
          err,
          userId,
        });
      }
    }
  }
  await send(job);
  try {
    await redis.setEx(key, 3600, "{}");
  } catch (err) {
    // The message was already queued. Retrying here would deliver it twice.
    warn("Could not store email suppression window", { err, userId });
  }
}
