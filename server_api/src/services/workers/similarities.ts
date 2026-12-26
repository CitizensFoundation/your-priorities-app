import { worker, unknownJob } from "./handler.js";

export default worker<"process-similarities">(async (job) => {
  if (job.type !== "update-collection") unknownJob(job);
  // Collection updates remain disabled until the replacement service is enabled.
});
