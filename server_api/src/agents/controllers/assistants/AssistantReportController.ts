import type express from "express";
import log from "../../../utils/loggerTs.js";
import { markdownToDocx } from "../../../utils/markdownToDocx.js";
import type { AgentQueueManager } from "@policysynth/agents/operations/agentQueueManager.js";
import {
  type AssistantAccessService,
  parsePositiveInteger,
} from "../../services/assistantAccessService.js";
import { requireUser, type YpRequest } from "../../../httpTypes.js";

export class AssistantReportController {
  constructor(
    private readonly assistantAccessService: AssistantAccessService,
    private readonly agentQueueManager: AgentQueueManager,
  ) {}
  private async getLastStatusMessageFromDB(
    agentId: number,
  ): Promise<string | null> {
    const status = await this.agentQueueManager.getAgentStatus(agentId);
    return status ? status.messages[status.messages.length - 1] : null;
  }

  getDocxReport = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    if (!requireUser(req, res)) return;
    try {
      const domainId = parsePositiveInteger(req.params.domainId);
      const agentId = parsePositiveInteger(req.params.agentId);
      const runId = parsePositiveInteger(req.params.runId);
      if (!domainId || !agentId || !runId) {
        res.status(400).json({ error: "Invalid request parameters" });
        return;
      }

      const agentRun = await this.assistantAccessService.getOwnedRun({
        userId: req.user.id,
        runId,
        domainId,
        agentId,
      });
      if (!agentRun) {
        res.sendStatus(404);
        return;
      }

      const lastStatusMessage = await this.getLastStatusMessageFromDB(agentId);

      if (!lastStatusMessage) {
        res.status(404).send("No status message found.");
        return;
      }

      const regex = /<markdownReport>([\s\S]*?)<\/markdownReport>/i;
      const match = lastStatusMessage ? lastStatusMessage.match(regex) : null;

      if (!match || match.length < 2) {
        log.error("No <markdownReport>...</markdownReport> content found.");
        res
          .status(400)
          .send("No <markdownReport>...</markdownReport> content found.");
        return;
      }

      const markdownContent = match[1];

      if (!markdownContent) {
        log.error("No markdown content found.");
        res.status(400).send("No markdown content found.");
        return;
      }

      const docxBuffer = await markdownToDocx(markdownContent);

      log.debug(`docxBuffer: ${docxBuffer.length}`);

      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      res.setHeader(
        "Content-disposition",
        'attachment; filename="converted.docx"',
      );

      res.send(docxBuffer);
    } catch (error) {
      log.error("Error converting Markdown to DOCX:", error);
      res.status(500).send("Server error");
    }
  };
}
