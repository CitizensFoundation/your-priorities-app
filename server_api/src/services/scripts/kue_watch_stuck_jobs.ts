import type { YpQueue } from "../workers/queue.js";
import { queueCounts, runQueueReport } from "./queueReport.js";

// BullMQ workers already check for missing locks. Inspect active jobs without
// reclaiming work from another worker or printing its payload or Redis URL.
export async function activeJobs(queues: YpQueue) {
  const counts = await queueCounts(queues);
  const snapshot = Date.now();
  const report = [];
  for (const row of counts) {
    if (!row.active) continue;
    const queue = queues.getQueue(row.name);
    const jobs = await queue.getActive(0, row.active - 1);
    report.push({
      ...row,
      workers: await queue.getWorkersCount(),
      jobs: jobs.map((job) => ({
        id: job.id,
        activeForMs:
          job.processedOn === undefined
            ? null
            : Math.max(0, snapshot - job.processedOn),
      })),
    });
  }
  return report;
}
if (import.meta.main) await runQueueReport(activeJobs);
