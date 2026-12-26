import type WebSocket from "ws";
import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { AiHelper } from "../../services/engine/allOurIdeas/aiHelper.js";
import log from "../../utils/loggerTs.js";
import { pairwise } from "./pairwise.js";
import { analyze } from "./analysis.js";

export class AnalysisController {
  constructor(private readonly clients: Map<string, WebSocket>) {}
  readonly analysis: ApiHandler = async (req, res) => {
    const { groupId, analysisIndex, analysisTypeIndex, wsClientSocketId } =
      req.params;
    const { requestId, languageName } = req.query;
    const response = await analyze(
      {
        groupId,
        analysisIndex,
        analysisTypeIndex,
        requestId,
        languageName,
        redis: req.redisClient,
      },
      {
        client: pairwise,
        async load(id) {
          const group = await models.Group.findByPk(id, {
            attributes: ["id", "configuration"],
          });
          if (!group) return null;
          const earl = group.configuration?.allOurIdeas?.earl;
          return {
            questionId: earl?.question_id,
            analyses: earl?.configuration?.analysis_config?.analyses,
          };
        },
        generate: (...args) =>
          new AiHelper(this.clients.get(wsClientSocketId)).getAiAnalysis(
            ...args,
          ),
        report: (error) => log.error(error),
      },
    );
    res.status(response.code).send(response.body);
  };
}
