import models from "../../models/index.cjs";
import { ensureBulkDispatchTable } from "../../migration.js";
import { recoverBulkDispatches } from "../engine/posts/bulkDispatch.js";
import { dispatchApprovalDeliveries } from "../engine/notifications/approvalDispatch.js";
import { dispatchApprovalRequests } from "../engine/notifications/generate_post_notifications.js";
import type { JobName } from "./jobTypes.js";
import i18n from "../utils/i18n.js";
import Backend from "i18next-fs-backend";
import log from "../../utils/loggerTs.js";
import path from "node:path";
import activity from "./activity.js";
import notification_delivery from "./notification_delivery.js";
import notification_news_feed from "./notification_news_feed.js";
import bulk_status_update from "./bulk_status_update.js";
import deletions from "./deletions.js";
import delayedJobs from "./delayed_jobs.js";
import anonymizations from "./anonymizations.js";
import moderation from "./moderation.js";
import email from "./email.js";
import queue from "./queue.cjs";
import speechToText from "./speech_to_text.js";
import similarities from "./similarities.js";
import reports from "./reports.js";
import marketing from "./marketing.js";
import fraudManagement from "./fraud_management.js";
import { registerWorkers } from "./registry.js";

const localesPath = path.resolve(import.meta.dirname, "../locales");

// Do not accept work until the database and the translation resources are ready.
await Promise.all([
  models.initialization,
  i18n.use(Backend).init(
    {
      preload: [
        "en",
        "fr",
        "mk",
        "cy",
        "sk",
        "bg",
        "cs",
        "it",
        "da",
        "kl",
        "th",
        "es",
        "cnr",
        "lv",
        "et",
        "el",
        "sv",
        "sq",
        "uz",
        "uk",
        "ca",
        "hr",
        "ro",
        "ru",
        "ro_md",
        "pt_br",
        "hu",
        "tr",
        "is",
        "nl",
        "no",
        "pl",
        "zh_tw",
        "ky",
      ],

      fallbackLng: "en",
      lowerCaseLng: true,

      // this is the defaults
      backend: {
        // path where resources get loaded from
        loadPath: localesPath + "/{{lng}}/translation.json",

        // path to post missing resources
        addPath: localesPath + "/{{lng}}/translation.missing.json",

        // jsonIndent to use when storing json files
        jsonIndent: 2,
      },
    },
    (err) => {
      if (err)
        log.warn("Some worker translations could not be loaded", { err });
    },
  ),
]);
await ensureBulkDispatchTable(models.sequelize);
await registerWorkers(
  queue,
  {
    "send-one-email": (data, done) => email.process(data, done),
    "process-notification-delivery": (data, done) =>
      notification_delivery.process(data, done),
    "process-activity": (data, done) => activity.process(data, done),
    "delayed-job": (data, done) => delayedJobs.process(data, done),
    "process-notification-news-feed": (data, done) =>
      notification_news_feed.process(data, done),
    "process-bulk-status-update": (data, done) =>
      bulk_status_update.process(data, done),
    "process-deletion": (data, done) => deletions.process(data, done),
    "process-anonymization": (data, done) => anonymizations.process(data, done),
    "process-voice-to-text": (data, done) => speechToText.process(data, done),
    "process-moderation": (data, done) => moderation.process(data, done),
    "process-similarities": (data, done) => similarities.process(data, done),
    "process-fraud-action": (data, done) => fraudManagement.process(data, done),
    "process-reports": (data, done) => reports.process(data, done),
    "process-marketing": (data, done) => marketing.process(data, done),
  },
  async () => {
    const { GenerativeAiWorker } = await import("./generativeAi.js");
    const worker = new GenerativeAiWorker();
    return (data, done) => worker.process(data, done);
  },
);

// Each queue can resume its own committed work even if the other is down.
function startRecovery(name: JobName, recover: () => Promise<void>) {
  const owner = queue.getQueue(name);
  const run = async () => {
    if (owner.closing) return;
    try {
      await recover();
    } catch (error) {
      log.error("Could not resume pending jobs", { name, error });
    }
    if (!owner.closing) setTimeout(run, 60_000).unref();
  };
  return run();
}

await Promise.all([
  startRecovery("process-bulk-status-update", recoverBulkDispatches),
  startRecovery("process-activity", dispatchApprovalRequests),
  startRecovery("process-notification-delivery", () =>
    dispatchApprovalDeliveries(models),
  ),
]);
