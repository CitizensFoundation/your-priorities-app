import type WebSocket from "ws";
import type { Response } from "express";
import type { YpAgentAssistant } from "../../assistants/agentAssistant.js";
import type { AssistantMemoryController } from "./AssistantMemoryController.js";
import type { YpRequest } from "../../../httpTypes.js";
import log from "../../../utils/loggerTs.js";

type SessionAssistant = Pick<
  YpAgentAssistant,
  "initialize" | "conversation" | "destroy"
>;
type CreateAssistant = (
  ...args: ConstructorParameters<typeof YpAgentAssistant>
) => SessionAssistant;

interface ActiveSession {
  assistant: SessionAssistant;
  socket: WebSocket;
  cleanup: () => void;
}

export class AssistantSessionController {
  private readonly active = new Map<string, ActiveSession>();
  constructor(
    private readonly wsClients: Map<string, WebSocket>,
    private readonly memory: Pick<
      AssistantMemoryController,
      "loadMemoryWithOwnership"
    >,
    private readonly create: CreateAssistant,
  ) {}

  readonly startVoiceSession = (req: YpRequest, res: Response) =>
    this.start(req, res, true);
  readonly sendChatMessage = (req: YpRequest, res: Response) =>
    this.start(req, res, false);

  private release(key: string, expected?: SessionAssistant) {
    const session = this.active.get(key);
    // A replaced chat may fail asynchronously after a new session has started.
    if (!session || (expected && session.assistant !== expected)) return;
    this.active.delete(key);
    session.socket.removeListener("close", session.cleanup);
    session.socket.removeListener("error", session.cleanup);
    try {
      session.assistant.destroy();
    } catch (error) {
      log.error("Error cleaning up assistant instance:", error);
    }
  }

  private async start(req: YpRequest, res: Response, voice: boolean) {
    let cleanup: (() => void) | undefined;
    try {
      const memory = await this.memory.loadMemoryWithOwnership(req, res);
      if (!memory) return;
      const { wsClientId, chatLog } = req.body;
      const socket =
        typeof wsClientId === "string"
          ? this.wsClients.get(wsClientId)
          : undefined;
      if (!socket) {
        res.status(400).json({ error: "Invalid WebSocket client" });
        return;
      }
      const key = memory.redisKey;
      this.release(key);
      const assistant = this.create(
        wsClientId,
        this.wsClients,
        req.redisClient,
        voice,
        key,
        parseInt(req.params.domainId),
      );
      const onDisconnect = () => this.release(key, assistant);
      cleanup = onDisconnect;
      this.active.set(key, { assistant, socket, cleanup: onDisconnect });
      socket.once("close", onDisconnect);
      socket.once("error", onDisconnect);
      if (voice) {
        await assistant.initialize();
      } else {
        void assistant.conversation(chatLog).catch((error) => {
          log.error("Error initializing chat assistant:", error);
          onDisconnect();
        });
      }
      res.status(200).json({
        message: voice
          ? "Voice session initialized"
          : "Chat session initialized",
        wsClientId,
      });
    } catch (error) {
      cleanup?.();
      log.error("Error starting assistant session:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
}
