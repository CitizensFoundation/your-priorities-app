import { worker, unknownJob } from "./handler.js";
import { sendCampaign } from "../engine/marketing/campaign.js";

export default worker<"process-marketing">(async (job) => {
  if (job.type !== "send-campaign") unknownJob(job);
  await sendCampaign(job);
});
