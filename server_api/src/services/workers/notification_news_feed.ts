import models from "../../models/index.cjs";
import { generateFromNotification } from "../engine/news_feeds/generate_from_notifications.js";
import type { JobDone, JobPayloads } from "./jobTypes.js";

type FeedJob = JobPayloads["process-notification-news-feed"];

async function deliver({ id }: FeedJob) {
  const activity = { model: models.AcActivity, as: "AcActivities" as const };
  const notification = await models.AcNotification.findByPk(id, {
    order: [[activity, "updated_at", "asc"]],
    include: [
      {
        ...activity,
        required: true,
        include: [
          {
            model: models.Post,
            attributes: ["id", "user_id"],
            required: false,
          },
        ],
      },
    ],
    rejectOnEmpty: true,
  });
  switch (notification.type) {
    case "notification.post.new":
    case "notification.post.endorsement":
    case "notification.point.new":
    case "notification.point.quality":
      await generateFromNotification(notification);
  }
}

export default {
  process(job: FeedJob, done: JobDone) {
    deliver(job).then(() => done(), done);
  },
};
