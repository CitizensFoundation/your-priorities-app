// AgentNotificationEmailService.ts

import models from "../../models/index.cjs";
import { EmailTemplateRenderer } from "./emailTemplateRenderer.js";
import queue from "../../services/workers/queue.cjs";
import { NotificationAgentQueueManager } from "./notificationAgentQueueManager.js";
const { Group, Community, Domain } = models;

import log from "../../utils/loggerTs.js";

export class AgentInviteManager {
  /**
   * Send a notification email to group admins about the current workflow step or completion.
   */
  public static async sendInviteEmail(
    link: string,
    agentRunId: number,
    groupId: number,
    senderUser: { name?: string | null },
    inviteeEmail: string
  ): Promise<void> {
    try {
      const agentRun = await NotificationAgentQueueManager.getAgentRun(agentRunId);

      if (!agentRun) {
        log.error("Agent run not found");
        return;
      }

      const subject = `${agentRun?.Subscription?.Plan?.AgentProduct?.name} - ${
        agentRun?.workflow?.steps[agentRun?.workflow?.currentStepIndex]?.shortName
      } invite`;

      const group = await Group.findOne({
        where: { id: groupId },
        include: [
          {
            model: Community,
            attributes: ["id", "name"],
            include: [{ model: Domain, attributes: ["id", "name", "domain_name"] }],
          },
        ],
      });
      if (!group?.Community?.Domain) throw new Error("Missing notification group or domain");

      const emailContent = EmailTemplateRenderer.renderEmail(
        "",
        senderUser.name ?? "",
        agentRun.Subscription?.Plan?.AgentProduct?.name || "",
        agentRun.workflow,
        link,
        "https://evoly.ai/is/amplifier/img/amplifier-logo.png",
        "https://evoly.ai/is/amplifier/img/evoly-bw-logo.png",
        "https://evoly.ai/",
        "© 2024 Evoly ehf, Vegmuli 8, 108, Reykjavik, Iceland"
      );

      queue.add(
        "send-one-email",
        {
          subject: subject,
          template: "general_user_notification",
          user: { id: null, email: inviteeEmail, name: inviteeEmail },
          domain: group.Community?.Domain,
          group: group,
          object: {},
          header: "",
          content: emailContent,
          link: link,
          skipHeaderAndFooter: true,
        },
        { priority: "high" }
      );

      log.info("AgentInviteManager: Email enqueued successfully");
    } catch (error) {
      log.error("AgentInviteManager: Error sending notification email", error);
      throw error;
    }
  }
}
