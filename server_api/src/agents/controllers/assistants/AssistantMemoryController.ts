import type express from "express";
import log from "../../../utils/loggerTs.js";
import { buildAssistantMemoryRedisKey } from "../../services/assistantKeys.js";
import type { YpRequest } from "../../../httpTypes.js";

export class AssistantMemoryController {
  private readonly defaultStartAgentMode: YpAssistantMode =
    "agent_selection_mode";

  private getMemoryRedisKey(req: YpRequest): string | null {
    const userIdentifier =
      req.body?.clientMemoryUuid || req.query.clientMemoryUuid;
    return buildAssistantMemoryRedisKey(req.params.domainId, userIdentifier);
  }

  async loadMemoryWithOwnership(
    req: YpRequest,
    res: express.Response,
  ): Promise<YpBaseAssistantMemoryData | undefined> {
    const redisKey = this.getMemoryRedisKey(req);
    if (!redisKey) {
      res.status(400).json({ error: "Invalid assistant memory request" });
      return;
    }
    try {
      const raw = await req.redisClient.get(redisKey);
      if (!raw) {
        const memory: YpBaseAssistantMemoryData & {
          completeChatLog: YpSimpleChatLog[];
        } = {
          redisKey,
          chatLog: [],
          completeChatLog: [],
          currentMode: this.defaultStartAgentMode,
          modeHistory: [],
          modeData: undefined,
          ownerUserId: req.user?.id ?? null,
        };
        await req.redisClient.set(redisKey, JSON.stringify(memory));
        return memory;
      }
      const memory: YpBaseAssistantMemoryData = JSON.parse(raw);
      if (memory.ownerUserId !== null) {
        if (!req.user) {
          res.status(401).json({ error: "Unauthorized" });
          return;
        }
        if (memory.ownerUserId !== req.user.id) {
          res.status(403).json({ error: "Forbidden" });
          return;
        }
      } else if (req.user) {
        memory.ownerUserId = req.user.id;
        await req.redisClient.set(redisKey, JSON.stringify(memory));
      }
      return memory;
    } catch (error) {
      log.error("Error loading memory:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }

  updateAssistantMemoryLoginStatus = async (
    req: YpRequest,
    res: express.Response,
  ): Promise<void> => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    try {
      const memory = await this.loadMemoryWithOwnership(req, res);
      if (!memory) return; // already 401/403 if not allowed

      memory.currentUser = {
        id: req.user.id,
        name: req.user.name ?? "",
        email: req.user.email,
      };
      await req.redisClient.set(memory.redisKey, JSON.stringify(memory));

      res.sendStatus(200);
    } catch (error) {
      log.error("Error updating login status:", error);
      res.sendStatus(500);
    }
  };

  clearChatLog = async (req: YpRequest, res: express.Response) => {
    try {
      const memory = await this.loadMemoryWithOwnership(req, res);
      if (!memory) return; // loadMemoryWithOwnership has already sent 401/403 if needed

      // Now we know this request is allowed to see/modify the memory
      if (!memory.allChatLogs) {
        memory.allChatLogs = [];
      }
      if (memory.chatLog) {
        memory.allChatLogs = [...memory.allChatLogs, ...memory.chatLog];
      }
      memory.chatLog = [];
      memory.currentMode = this.defaultStartAgentMode;
      memory.haveShownConfigurationWidget = false;
      memory.haveShownLoginWidget = false;
      memory.currentAgentStatus = undefined;

      if (!req.user && memory.ownerUserId === null) {
        memory.currentUser = undefined;
      }

      await req.redisClient.set(memory.redisKey, JSON.stringify(memory));

      res.sendStatus(200);
    } catch (error) {
      log.error("Error clearing chat log:", error);
      res.sendStatus(500);
    }
  };

  getMemory = async (req: YpRequest, res: express.Response) => {
    const memory = await this.loadMemoryWithOwnership(req, res);
    if (!memory) return;

    res.json(memory);
  };
}
