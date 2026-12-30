import OpenAI from "openai";
import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import log from "../../utils/loggerTs.js";
import { AiHelper } from "../../services/engine/allOurIdeas/aiHelper.js";
import { pairwise, decodeChoice, type RemoteChoice } from "./pairwise.js";

async function review(earl: AoiEarlData, newIdea: string) {
  const config = earl.configuration;
  if (!process.env.OPENAI_API_KEY || !config?.enableAiModeration)
    return { flagged: false, deactivate: true };
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const result = await client.moderations.create({ input: newIdea });
  const flagged = result.results[0].flagged;
  if (flagged || !config.moderationPrompt)
    return { flagged, deactivate: flagged };
  const passed = await new AiHelper().getModerationResponse(
    config.moderationPrompt,
    earl.question?.name ?? "",
    newIdea,
  );
  return { flagged, deactivate: !passed };
}

export class ModerationController {
  static readonly addIdea: ApiHandler = async (req, res) => {
    const { newIdea } = req.body;
    const { groupId, questionId } = req.params;
    try {
      const group = await models.Group.findByPk(groupId, {
        attributes: ["id", "configuration"],
      });
      const earl = group?.configuration?.allOurIdeas?.earl;
      if (!earl) return res.status(404).send("Not found");
      const choice = decodeChoice(
        await pairwise.json<RemoteChoice>("/choices.json", "POST", {
          visitor_identifier: req.session.id,
          local_identifier: req.user?.id ?? req.session.id,
          data: { content: newIdea },
          question_id: questionId,
        }),
      );
      const { flagged, deactivate } = await review(earl, newIdea);
      if (deactivate) {
        await pairwise.request(
          `/questions/${questionId}/choices/${choice.id}.json`,
          "PUT",
          { active: false },
        );
        choice.active = false;
      }
      res.json({
        active: choice.active,
        flagged,
        choice,
        choice_status: choice.active ? "active" : "inactive",
        message: `You just submitted: ${escape(newIdea)}`,
      });
    } catch (error) {
      log.error(error);
      res.status(500).json({ error: "Addition of new idea failed" });
    }
  };
}
