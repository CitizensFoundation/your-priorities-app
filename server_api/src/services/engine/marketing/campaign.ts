import models from "../../../models/index.cjs";
import type { JobPayloads } from "../../workers/jobTypes.js";

export async function sendCampaign({
  jobId,
  campaignId,
}: JobPayloads["process-marketing"]) {
  // The old implementation had no SMS transport. Record the failure on the
  // progress row so polling clients can distinguish it from a pending send.
  const campaign = await models.AcCampaign.findByPk(campaignId, {
    attributes: ["id"],
  });
  const message = campaign
    ? "Twilio client not initialized"
    : "Campaign not found";
  await models.AcBackgroundJob.updateErrorAsync(jobId, message);
  throw new Error(message);
}
