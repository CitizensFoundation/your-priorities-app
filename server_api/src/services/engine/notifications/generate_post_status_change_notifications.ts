import type { AcActivity } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import { isPublished } from "./deliveryFilter.js";
import { Recipients } from "./notifications_utils.js";

export async function generatePostStatusChangeNotification(
  activity: AcActivity,
) {
  if (
    !activity.post_id ||
    activity.object?.bulkStatusUpdate ||
    !isPublished(activity.Post)
  )
    return;
  const endorsements = await models.Endorsement.findAll({
    where: { post_id: activity.post_id },
    attributes: ["id", "user_id"],
    include: [
      {
        model: models.User,
        required: true,
        attributes: ["id", "last_login_at"],
      },
    ],
  });
  const recipients = new Recipients(
    activity,
    "notification.post.status.change",
  );
  recipients.add(
    endorsements.map((row) => row.User),
    "priority",
  );
  await recipients.notify();
}
