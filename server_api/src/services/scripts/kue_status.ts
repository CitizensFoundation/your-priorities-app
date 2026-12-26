// Preserve the old operator entry point. Current jobs use the BullMQ registry.
import { queueCounts, runQueueReport } from "./queueReport.js";
export { queueCounts };
if (import.meta.main) await runQueueReport(queueCounts);
