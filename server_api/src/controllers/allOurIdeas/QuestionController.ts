import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { pairwise } from "./pairwise.js";

export class QuestionController {
  static readonly getAoiSiteStats: ApiHandler = async (_req, res) => {
    try {
      const stats = await pairwise.json<AoiSiteStats>(
        "/questions/site_stats.json",
      );
      // Includes the original allourideas.org totals as of March 24, 2024.
      stats.choices_count += 1499910;
      stats.total_questions = (await models.Group.count()) + 27555;
      stats.votes_count += 60200000;
      res.send(stats);
    } catch (error) {
      log.error(error);
      res
        .status(500)
        .json({ error: "Failed to fetch total vote and questions count" });
    }
  };

  static readonly showEarl: ApiHandler = async (req, res) => {
    try {
      const group = await models.Group.findByPk(req.params.groupId, {
        attributes: ["id", "configuration"],
      });
      const earl = group?.configuration?.allOurIdeas?.earl;
      if (!earl?.question_id) return res.status(404).send("Not found");
      const query = new URLSearchParams({
        with_prompt: "true",
        with_appearance: "true",
        with_visitor_stats: "true",
        visitor_identifier: req.session.id,
      });
      const question = await pairwise.json<AoiQuestionData>(
        `/questions/${earl.question_id}.json?${query}`,
      );
      const prompt = await pairwise.json<AoiPromptData>(
        `/questions/${question.id}/prompts/${question.picked_prompt_id}.json`,
      );
      res.json({ prompt, question });
    } catch (error) {
      log.error(error);
      res.status(500).send("An error occurred");
    }
  };

  static readonly createQuestion: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const { question, ideas } = req.body;
    if (!Array.isArray(ideas) || ideas.length < 4)
      return res.status(400).json({ error: "Invalid input" });
    try {
      const result = await pairwise.json<AoiQuestionData>(
        "/questions.json",
        "POST",
        {
          name: question,
          ideas: ideas
            .filter((idea) => typeof idea === "string" && idea.length > 3)
            .join("\r\n"),
          url: "noUrl",
          information: "noInformation",
          userId: req.user.id,
        },
      );
      res.json({ question_id: result.id });
    } catch (error) {
      log.error(error);
      res
        .status(500)
        .json({ error: "An error occurred during question creation" });
    }
  };

  static readonly updateQuestionName: ApiHandler = async (req, res) => {
    try {
      await pairwise.request(
        `/questions/${req.params.questionId}.json`,
        "PUT",
        { name: req.body.name },
      );
      res.json({ message: "Question name updated" });
    } catch (error) {
      log.error(error);
      res.status(422).json({ error: "Question update name failed" });
    }
  };
}
