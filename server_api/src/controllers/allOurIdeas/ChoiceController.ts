import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { resultOf } from "../../utils/callback.js";
import log from "../../utils/loggerTs.js";
import { pairwise } from "./pairwise.js";

function change(field: "data" | "active"): ApiHandler {
  return async (req, res) => {
    const { questionId, choiceId } = req.params;
    try {
      await pairwise.request(
        `/questions/${questionId}/choices/${choiceId}.json`,
        "PUT",
        { [field]: req.body[field] },
      );
      res.json({ message: `Choice ${field} updated` });
    } catch (error) {
      log.error(error);
      res
        .status(422)
        .json({
          error:
            field === "active"
              ? "Choice active failed"
              : "Choice update failed",
        });
    }
  };
}

export class ChoiceController {
  static readonly updateChoiceData = change("data");
  static readonly updateActive = change("active");

  static readonly getChoices: ApiHandler = async (req, res) => {
    try {
      const query = req.query.showAll
        ? "?include_inactive=true&show_all=true"
        : "";
      res.json(await pairwise.choices(req.params.questionId, query));
    } catch (error) {
      log.error(error);
      res.status(500).send("An error occurred");
    }
  };

  static readonly getTranslatedText: ApiHandler = async (req, res) => {
    try {
      res.send(
        await resultOf((done) =>
          models.AcTranslationCache.getTranslation(req, {}, done),
        ),
      );
    } catch (error) {
      log.error(error);
      res.status(500).send("A getTranslatedText error occurred");
    }
  };
}
