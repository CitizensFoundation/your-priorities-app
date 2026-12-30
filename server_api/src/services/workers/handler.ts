import type { JobPayloads, JobName } from "./jobTypes.js";

export interface JobProcessor<K extends JobName> {
  process(payload: JobPayloads[K], done: (error?: unknown) => void): void;
}

/** One completion callback per BullMQ job, including rejected async operations. */
export function worker<K extends JobName>(
  handle: (payload: JobPayloads[K]) => Promise<void>,
): JobProcessor<K> {
  return {
    process(payload: JobPayloads[K], done: (error?: unknown) => void) {
      handle(payload).then(() => done(), done);
    },
  };
}

export function unknownJob(job: { type: string }): never {
  throw new Error("Unknown type for workPackage: " + job.type);
}
