import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import { TranslationEditor } from "../shared/TranslationEditor.js";
import { sendGroupOrError } from "./responses.js";
import { allowedTextTypesForGroup } from "./translationFields.js";

const editor = new TranslationEditor("group");
export class GroupTranslationController {
  static readonly text: ApiHandler = function (req, res) {
    if (typeof req.query.textType !== "string") return res.sendStatus(401);
    if (
      req.query.textType.indexOf("group") > -1 ||
      allowedTextTypesForGroup.indexOf(req.query.textType) > -1
    ) {
      models.Group.findOne({
        where: {
          id: req.params.id,
        },
        attributes: ["id", "name", "objectives", "configuration"],
      })
        .then(function (group) {
          if (group) {
            models.AcTranslationCache.getTranslation(
              req,
              group,
              function (error, translation) {
                if (error) {
                  sendGroupOrError(
                    res,
                    req.params.id,
                    "translated",
                    req.user,
                    error,
                    500,
                  );
                } else {
                  res.send(translation);
                }
              },
            );
            log.info("Group translatedTitle", { context: "translated" });
          } else {
            sendGroupOrError(
              res,
              req.params.id,
              "translated",
              req.user,
              "Not found",
              404,
            );
          }
        })
        .catch(function (error) {
          sendGroupOrError(res, null, "translated", req.user, error);
        });
    } else {
      sendGroupOrError(
        res,
        req.params.id,
        "translated",
        req.user,
        "Wrong textType",
        401,
      );
    }
  };

  static readonly surveyQuestions: ApiHandler = function (req, res) {
    const targetLanguage = req.query.targetLanguage;
    if (typeof targetLanguage !== "string") return res.sendStatus(400);
    models.AcTranslationCache.getSurveyQuestionTranslations(
      req.params.id,
      targetLanguage,
      (error, translations) => {
        if (error) {
          sendGroupOrError(
            res,
            req.params.id,
            "translatedSurveyQuestions",
            req.user,
            error,
            500,
          );
        } else {
          res.send(translations);
        }
      },
    );
  };

  static readonly registrationQuestions: ApiHandler = function (req, res) {
    const targetLanguage = req.query.targetLanguage;
    if (typeof targetLanguage !== "string") return res.sendStatus(400);
    models.AcTranslationCache.getRegistrationQuestionTranslations(
      req.params.id,
      targetLanguage,
      (error, translations) => {
        if (error) {
          sendGroupOrError(
            res,
            req.params.id,
            "translatedRegistrationQuestions",
            req.user,
            error,
            500,
          );
        } else {
          res.send(translations);
        }
      },
    );
  };

  static readonly allTexts = editor.allTexts;
  static readonly update = editor.update;
  static readonly updateStructured = editor.updateStructured;
}
