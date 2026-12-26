import { Notifier } from "@airbrake/node";
import log from "./loggerTs.js";

function createNotifier() {
  const projectId = process.env.AIRBRAKE_PROJECT_ID;
  if (!projectId) return null;
  try {
    return new Notifier({
      projectId: Number(projectId),
      projectKey:
        process.env.AIRBRAKE_API_KEY || process.env.AIRBRAKE_PROJECT_KEY || "",
      performanceStats: false,
    });
  } catch (error) {
    log.error(error);
    return null;
  }
}

export default createNotifier();
