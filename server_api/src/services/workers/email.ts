import {
  renderEmail,
  validRecipient,
} from "../engine/notifications/emails_utils.js";
import {
  configuredTransport,
  type MailTransport,
} from "../engine/notifications/mailTransport.js";
import log from "../../utils/loggerTs.js";
import { worker } from "./handler.js";

export function emailWorker(
  transport: () => MailTransport | undefined = configuredTransport,
) {
  return worker<"send-one-email">(async (job) => {
    if (!validRecipient(job.user?.email)) return;
    const message = await renderEmail(job);
    const sender = transport();
    if (!sender) {
      log.warn("Email worker has no configured transport", {
        userId: job.user.id,
      });
      return;
    }
    try {
      await sender.sendMail(message);
    } catch (error) {
      if (process.env.AIRBRAKE_PROJECT_ID) {
        const { default: airbrake } = await import("../utils/airbrake.js");
        void airbrake
          ?.notify(
            error instanceof Error ? error : new Error("Email delivery failed"),
          )
          .catch((err: unknown) =>
            log.error("Airbrake notification failed", { err }),
          );
      }
      throw error;
    }
  });
}
export default emailWorker();
