import { EventEmitter } from "node:events";
import { Queue, Worker, type Job, type JobsOptions } from "bullmq";
import log from "../../utils/loggerTs.js";
import { normalizeRedisUrl } from "../../utils/redisUrl.js";
import airbrake from "../utils/airbrake.js";
import type {
  JobDone,
  JobName,
  JobPayloads,
  QueuePriority,
} from "./jobTypes.js";

EventEmitter.defaultMaxListeners = 100;

export function queueOptions(env: NodeJS.ProcessEnv) {
  const url = new URL(
    normalizeRedisUrl(
      env.REDIS_WORKER_URL ?? env.REDIS_URL ?? "redis://localhost:6379",
    ),
  );
  return {
    prefix:
      env.MAIN_WORKER_QUEUE_NAME ||
      env.MAIN_QUEUE_NAME ||
      env.BULL_PREFIX ||
      "mainYpQueue",
    connection: {
      host: url.hostname,
      port: parseInt(url.port) || 6379,
      password: url.password || undefined,
      username: url.username || undefined,
      ...(url.protocol === "rediss:"
        ? { tls: { rejectUnauthorized: false } }
        : {}),
    },
  };
}

const priorities = { now: 1, critical: 5, high: 100, medium: 1000, low: 10000 };
const defaults = { attempts: 1, removeOnComplete: true, removeOnFail: true };

// Two agent callers pass an object as the third argument. The original switch
// treated that shape as medium. Changing it would reorder existing queues.
type PriorityArgument = QueuePriority | { priority: QueuePriority };
export function jobOptions(
  priority?: PriorityArgument,
  options?: JobsOptions,
): JobsOptions {
  return {
    ...defaults,
    ...options,
    priority:
      typeof priority === "string"
        ? (priorities[priority] ?? priorities.medium)
        : priorities.medium,
  };
}

type CallbackProcessor<T> = (job: T, callback: JobDone) => void | Promise<void>;

export function wrapProcessor<T>(processor: CallbackProcessor<T>) {
  return (job: T) =>
    new Promise<unknown>((resolve, reject) => {
      const result = processor(job, (error, value) =>
        error ? reject(error) : resolve(value),
      );
      // A rejected async handler may never reach its completion callback.
      if (result) void result.catch(reject);
    });
}

function reportError(context: string, error: Error) {
  log.error(context, { error });
  if (airbrake) {
    void airbrake
      .notify(error instanceof Error ? error : new Error(String(error)))
      .then((result) => {
        if (result.error)
          log.error("AirBrake Error", {
            context: "airbrake",
            err: result.error,
            errorStatus: 500,
          });
      })
      .catch((err: unknown) => log.error("AirBrake Error", { err }));
  }
}

export class YpQueue {
  private readonly pending = new Set<Promise<void>>();
  private readonly workers = new Map<JobName, Pick<Worker, "close">>();
  private readonly queues = new Map<
    JobName,
    Queue<unknown, unknown, JobName>
  >();
  readonly queuePrefix: string;

  constructor(private readonly settings = queueOptions(process.env)) {
    this.queuePrefix = settings.prefix;
    log.info("Starting app access to BullMQ Queue", {
      host: settings.connection.host,
      prefix: settings.prefix,
    });
  }

  process<Name extends JobName>(
    name: Name,
    concurrency: number,
    processor: CallbackProcessor<Job<JobPayloads[Name], unknown, Name>>,
  ) {
    if (this.workers.has(name)) {
      log.warn("Processor already registered, skipping re-registration", {
        name,
      });
      return;
    }
    const queue = this.getQueue(name);
    log.info("Registered processor", { name, concurrency, queue: queue.name });
    const worker = new Worker<JobPayloads[Name], unknown, Name>(
      queue.name,
      wrapProcessor(processor),
      {
        connection: this.settings.connection,
        concurrency,
        name,
      },
    );
    this.workers.set(name, worker);
    this.setupWorkerEvents(worker);
  }

  add<Name extends JobName>(
    name: Name,
    workPackage: JobPayloads[Name],
    priority?: PriorityArgument,
    options?: JobsOptions,
  ) {
    const pending = this.enqueue(name, workPackage, priority, options).catch(
      (error: Error) => reportError("Queue Error", error),
    );
    this.pending.add(pending);
    void pending.finally(() => this.pending.delete(pending));
  }

  // Batch commands must wait for Redis to accept a job before closing the queue.
  async enqueue<Name extends JobName>(
    name: Name,
    workPackage: JobPayloads[Name],
    priority?: PriorityArgument,
    options?: JobsOptions,
  ) {
    await this.getQueue(name).add(
      name,
      workPackage,
      jobOptions(priority, options),
    );
  }

  getQueue(name: JobName) {
    const existing = this.queues.get(name);
    if (existing) return existing;

    const queue = new Queue<unknown, unknown, JobName>(
      this.queuePrefix + "-" + name,
      {
        connection: this.settings.connection,
        defaultJobOptions: defaults,
      },
    );
    queue.on("error", (error) => reportError("Queue Error", error));
    this.queues.set(name, queue);
    return queue;
  }

  async close() {
    await Promise.all(
      [...this.workers.values()].map((worker) => worker.close()),
    );
    this.workers.clear();
    // Short-lived CLI processes can finish just after an afterCommit handler
    // queues work. Let those writes finish before disconnecting from Redis.
    await Promise.all(this.pending);
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    this.queues.clear();
  }

  private setupWorkerEvents<Name extends JobName>(
    worker: Worker<JobPayloads[Name], unknown, Name>,
  ) {
    worker.on("active", (job) =>
      log.info("JQ", { id: job.id, name: job.name }),
    );
    worker.on("completed", (job) =>
      log.info("JC", { id: job.id, name: job.name }),
    );
    worker.on("failed", (job, error) => {
      log.error("Job Failed", {
        id: job?.id ?? null,
        name: job?.name ?? null,
        error,
      });
    });
    worker.on("stalled", (id) => log.info("Job Stalled", { id }));
    worker.on("progress", (job, progress) =>
      log.info("Job Progress", { id: job.id, progress }),
    );
    worker.on("error", (error) => reportError("Worker Error", error));
  }
}
