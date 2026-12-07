const log = require('../../utils/logger.cjs');

var airbrake = null;
if(process.env.AIRBRAKE_PROJECT_ID) {
  airbrake = require('../utils/airbrake.cjs');
}

const { Queue, Worker } = require('bullmq');

const { queueRedisOptions, workerQueuePrefix } = require("../../utils/connectionPolicy.js");
const redisConnection = queueRedisOptions(process.env.REDIS_WORKER_URL ?? process.env.REDIS_URL);

const EventEmitter = require('events');
EventEmitter.defaultMaxListeners = 100;

const queuePrefix = workerQueuePrefix();

class YpQueue {
  constructor() {
    log.info("Create YpQueue")
    this.processors = new Map(); // Store processors per job name
    this.workers = new Map(); // Store workers per job name
    this.queues = new Map(); // Store queues per job name
    this.queuePrefix = queuePrefix;
  }

  get defaultJobOptions() {
    return {
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true
    }
  }

  // Wrap callback-style processor to work with BullMQ's promise-based API
  wrapProcessor(processor) {
    return (job) => {
      return new Promise((resolve, reject) => {
        // Call the processor with job and a done callback
        processor(job, (error, result) => {
          if (error) {
            reject(error);
          } else {
            resolve(result);
          }
        });
      });
    };
  }

  process(name, concurrency, processor) {
    return this.processAsync(name, concurrency, this.wrapProcessor(processor));
  }

  processAsync(name, concurrency, processor) {
    if (this.workers.has(name)) {
      log.warn('Processor already registered, skipping re-registration', { name });
      return this.workers.get(name);
    }

    this.processors.set(name, processor);

    const queue = this.getQueue(name);

    log.info('Registered processor', { name, concurrency, queue: queue.name });

    const worker = new Worker(queue.name, processor, {
      connection: redisConnection,
      concurrency,
      name
    });

    this.workers.set(name, worker);
    this.setupWorkerEvents(worker);
    return worker;
  }

  add(name, workPackage, priority, options) {
    const queue = this.getQueue(name);
    const jobOptions = { ...this.defaultJobOptions, ...(options || {}) };

    let priorityNumber = 1000;

    switch (priority) {
      case 'now':
        priorityNumber = 1;
        break;
      case 'critical':
        priorityNumber = 5;
        break;
      case 'high':
        priorityNumber = 100;
        break;
      case 'medium':
        priorityNumber = 1000;
        break;
      case 'low':
        priorityNumber = 10000;
        break;
    }

    jobOptions.priority = priorityNumber;

    return queue.add(name, workPackage, jobOptions);
  }

  getQueue(name) {
    if (this.queues.has(name)) {
      return this.queues.get(name);
    }

    const queueName = name === 'password-recovery'
      ? `${this.queuePrefix}-${name}-${require('../../utils/recoveryQueue.js').recoveryPoolId()}`
      : `${this.queuePrefix}-${name}`;

    const queue = new Queue(queueName, {
      connection: redisConnection,
      defaultJobOptions: this.defaultJobOptions
    });

    queue.on('error', (error) => {
      log.error('Queue Error', { error });
      if (airbrake) {
        if (!(error instanceof Error)) {
          error = new Error(error);
        }
        airbrake.notify(error).then((airbrakeErr) => {
          if (airbrakeErr.error) {
            log.error("AirBrake Error", { context: 'airbrake', err: airbrakeErr.error, errorStatus: 500 });
          }
        });
      }
    });

    this.queues.set(name, queue);
    return queue;
  }

  setupWorkerEvents(worker) {
    worker.on('active', (job) => {
      log.info('JQ', { id: job.id, name: job.name });
    });

    worker.on('completed', (job) => {
      log.info('JC', { id: job.id, name: job.name });
    });

    worker.on('failed', (job, error) => {
      log.error('Job Failed', { id: job ? job.id : null, name: job ? job.name : null, error });
    });

    worker.on('stalled', (jobId) => {
      log.info('Job Stalled', { id: jobId });
    });

    worker.on('progress', (job, progress) => {
      log.info('Job Progress', { id: job.id, progress });
    });

    worker.on('error', (error) => {
      log.error('Worker Error', { error });
      if (airbrake) {
        if (!(error instanceof Error)) {
          error = new Error(error);
        }
        airbrake.notify(error).then((airbrakeErr) => {
          if (airbrakeErr.error) {
            log.error("AirBrake Error", { context: 'airbrake', err: airbrakeErr.error, errorStatus: 500 });
          }
        });
      }
    });
  }
}

module.exports = new YpQueue();
