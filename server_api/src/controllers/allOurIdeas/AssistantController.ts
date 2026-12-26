import type WebSocket from "ws";
import type { ApiHandler } from "../../httpTypes.js";
import { AiHelper } from "../../services/engine/allOurIdeas/aiHelper.js";
import { ExplainAnswersAssistant } from "../../services/engine/allOurIdeas/explainAnswersAssistant.js";

export class AssistantController {
  constructor(private readonly clients: Map<string, WebSocket>) {}
  readonly generateIdeas: ApiHandler = async (req, res) => {
    const { currentIdeas, wsClientSocketId, question } = req.body;
    const socket = this.clients.get(wsClientSocketId);
    if (!socket) return res.status(404).send("Websocket not found");
    await new AiHelper(socket).getAnswerIdeas(question, currentIdeas, "");
    res.sendStatus(200);
  };

  readonly llmAnswerExplain: ApiHandler = async (req, res) => {
    const { wsClientId, chatLog, languageName } = req.body;
    await new ExplainAnswersAssistant(
      wsClientId,
      this.clients,
      languageName,
    ).explainConversation(chatLog);
    res.sendStatus(200);
  };
}
