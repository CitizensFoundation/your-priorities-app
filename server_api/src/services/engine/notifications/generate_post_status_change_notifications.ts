import type { AcActivity } from "../../../models/instances.js";
import models from "../../../models/index.cjs";
import { Recipients } from "./notifications_utils.js";

export async function generatePostStatusChangeNotification(
  activity: AcActivity,
) {
  if (!activity.post_id || activity.object?.bulkStatusUpdate) return;
  const endorsements = await models.Endorsement.findAll({
    where: { post_id: activity.post_id },
    attributes: ["id", "user_id"],
    include: [
      {
        model: models.User,
        required: true,
        attributes: ["id", "name", "email"],
      },
    ],
  });
  await new Recipients(activity, "notification.post.status.change").add(
    endorsements.map((row) => row.User),
    "priority",
  );
}
