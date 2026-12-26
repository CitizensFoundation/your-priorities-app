import models from "../../models/index.cjs";
import { worker } from "./handler.js";
import {
  actionFor,
  validateMetadata,
} from "../engine/moderation/fraud/action.js";
import { scan } from "../engine/moderation/fraud/scan.js";
import { FraudDelete } from "../engine/moderation/fraud/FraudDelete.js";
import { targetId } from "../engine/content/target.js";

export default worker<"process-fraud-action">(async (payload) => {
  if (payload.type === "delete-job") {
    const jobId = targetId(payload.jobId, "jobId");
    const completed = await models.AcBackgroundJob.findOne({
      where: { id: jobId, progress: 100 },
      attributes: ["internal_data"],
    });
    const meta = completed?.internal_data;
    if (meta && "idsToDelete" in meta)
      await models.AcBackgroundJob.destroyJobAsync(jobId);
    return;
  }
  const job = actionFor(payload);
  const record = await models.AcBackgroundJob.findByPk(job.jobId, {
    attributes: ["id", "internal_data"],
  });
  validateMetadata(job, record?.internal_data);
  try {
    if (job.type === "get-items") await scan(job);
    else await new FraudDelete(job).deleteItems();
  } catch (error) {
    await models.AcBackgroundJob.updateErrorAsync(
      job.jobId,
      "Fraud action failed",
    );
    throw error;
  }
});
