import type { EmailJob } from "../../workers/jobTypes.js";

interface Dependencies {
  redis: {
    get(key: string): Promise<string | null>;
    setEx(key: string, seconds: number, value: string): Promise<unknown>;
  };
  send(job: EmailJob): void;
  warn(message: string, details: { err: unknown; userId: number | null }): void;
}

export const hiddenPointGroup = "hidden_public_group_for_domain_level_points";

/** Only immediate delivery is active. The scheduled digest producer remains disabled. */
export async function filterNotificationForDelivery(
  job: EmailJob,
  setting: AcNotificationSettingsDataItem | undefined,
  admin: () => Promise<boolean>,
  { redis, send, warn }: Dependencies,
) {
  const { email, id: userId } = job.user;
  if (
    !setting ||
    setting.method !== 2 ||
    setting.frequency !== 0 ||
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
  send(job);
  try {
    await redis.setEx(key, 3600, "{}");
  } catch (err) {
    // The message was already queued. Retrying here would deliver it twice.
    warn("Could not store email suppression window", { err, userId });
  }
}
