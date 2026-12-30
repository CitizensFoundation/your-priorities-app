import type { YpQueue } from "../workers/queue.js";
import { jobNames } from "../workers/registry.js";
import { runLocal } from "../../scripts/command.js";
import log from "../../utils/loggerTs.js";

export async function queueCounts(queues: YpQueue) {
  const counts = [];
  for (const name of jobNames) {
    const queue = queues.getQueue(name);
    const values = await queue.getJobCounts(
      "active",
      "waiting",
      "prioritized",
      "delayed",
      "completed",
      "failed",
      "waiting-children",
    );
    counts.push({
      name,
      active: values.active,
      waiting: values.waiting,
      prioritized: values.prioritized,
      delayed: values.delayed,
      completed: values.completed,
      failed: values.failed,
      waitingChildren: values["waiting-children"],
    });
  }
  return counts;
}

export async function runQueueReport(
  report: (queues: YpQueue) => Promise<unknown>,
) {
  const level = log.level;
  log.level = "error";
  try {
    await runLocal(async () => {
      const { default: queues } = await import("../workers/queue.cjs");
      try {
        console.log(JSON.stringify(await report(queues), null, 2));
      } finally {
        await queues.close();
      }
    });
  } finally {
    log.level = level;
  }
}
