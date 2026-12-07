import { DelayedError, type Job, type Worker } from "bullmq";
import { RecoveryKeyConfigurationError } from "../../utils/authSecrets.js";

const readinessInterval = 5000;
type ReadKeys = () => Promise<string[]>;

// Recheck at claim time, including when a new API starts between two polls.
export function recoveryProcessor(readKeys: ReadKeys, deliver: (job: Job, keys: string[]) => Promise<void>) {
  return async (job: Job, token?: string) => {
    let keys: string[] | undefined;
    try {
      keys = await readKeys();
      await deliver(job, keys);
    } catch (error) {
      if (keys && !(error instanceof RecoveryKeyConfigurationError)) throw error;
      // BullMQ's delayed transition releases the job without spending a delivery attempt.
      await job.moveToDelayed(Date.now() + readinessInterval, token);
      throw new DelayedError();
    }
  };
}

// Only this worker is paused. Other queues and other replicas continue consuming.
export function recoveryReadinessCheck(readKeys: ReadKeys, start: () => Worker, report: (ready: boolean) => void) {
  let worker: Worker | undefined;
  let ready: boolean | undefined;
  return async () => {
    let available = false;
    try {
      await readKeys();
      if (!worker) worker = start();
      else if (worker.isPaused()) await worker.resume();
      available = true;
    } catch {
      if (worker && !worker.isPaused()) await worker.pause(true);
    }
    if (ready !== available) report(available);
    ready = available;
  };
}

export function monitorRecovery(check: () => Promise<void>) {
  const poll = async () => {
    await check();
    setTimeout(poll, readinessInterval).unref();
  };
  void poll();
}
