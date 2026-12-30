import type { JobDone, JobName, JobPayloads } from "./jobTypes.js";
import type { YpQueue } from "./queue.js";

type Handler<K extends JobName> = (
  payload: JobPayloads[K],
  done: JobDone,
) => void | Promise<void>;
type InitialJob = Exclude<JobName, "process-generative-ai">;
type Handlers = { [K in InitialJob]: Handler<K> };

const concurrency = {
  "send-one-email": 20,
  "process-notification-delivery": 25,
  "process-activity": 10,
  "delayed-job": 15,
  "process-notification-news-feed": 10,
  "process-bulk-status-update": 1,
  "process-deletion": 5,
  "process-anonymization": 5,
  "process-voice-to-text": 1,
  "process-moderation": 1,
  "process-similarities": 1,
  "process-fraud-action": 2,
  "process-reports": 1,
  "process-marketing": 20,
} satisfies Record<InitialJob, number>;

const initialNames = Object.keys(concurrency) as InitialJob[];
export const jobNames: readonly JobName[] = [
  ...initialNames,
  "process-generative-ai",
];

// Keep the normal queues available while the optional image stack loads.
export async function registerWorkers(
  queue: Pick<YpQueue, "process">,
  handlers: Handlers,
  loadGenerativeAi: () => Promise<Handler<"process-generative-ai">>,
) {
  const register = <K extends InitialJob>(name: K) => {
    queue.process(name, concurrency[name], (job, done) =>
      handlers[name](job.data, done),
    );
  };
  for (const name of initialNames) register(name);

  const generate = await loadGenerativeAi();
  queue.process("process-generative-ai", 1, (job, done) =>
    generate(job.data, done),
  );
}
