import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import translation_helpersModule from "../../services/utils/translation_helpers.cjs";
const {
  updateAnswerTranslation,
  updateSurveyTranslation,
  getTranslatedTextsForGroup,
  updateTranslationForGroup,
} = translation_helpersModule;
import { sendGroupOrError } from "./responses.js";
import { allowedTextTypesForGroup } from "./translationFields.js";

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

  static readonly allTexts: ApiHandler = function (req, res) {
    getTranslatedTextsForGroup(
      req.query.targetLocale,
      req.params.id,
      (results: unknown, error?: unknown) => {
        if (error) {
          log.error("Error in getting translated texts", { error });
          res.sendStatus(500);
        } else {
          res.send(results);
        }
      },
    );
  };

  static readonly update: ApiHandler = function (req, res) {
    updateTranslationForGroup(
      req.params.id,
      req.body,
      (results: unknown, error?: unknown) => {
        if (error) {
          log.error("Error in updating translation", { error });
          res.sendStatus(500);
        } else {
          res.send(results);
        }
      },
    );
  };

  static readonly updateStructured: ApiHandler = function (req, res) {
    let textType;
    if (req.body.type == "registration") {
      textType = "GroupRegQuestions";
    } else if (req.body.type.indexOf("PostAnswer") > -1) {
      textType = "PostAnswer";
    } else {
      textType = "GroupQuestions";
    }

    if (textType === "PostAnswer") {
      let contentHash = req.body.type.split("-")[3];
      let postId = req.body.type.split("-")[1];

      updateAnswerTranslation(
        postId,
        textType,
        req.body.targetLocale,
        req.body.translations,
        contentHash,
        (results: unknown, error?: unknown) => {
          if (error) {
            log.error("Error in updating survey translation", { error });
            res.sendStatus(500);
          } else {
            res.send(results);
          }
        },
      );
    } else {
      updateSurveyTranslation(
        req.params.id,
        textType,
        req.body.targetLocale,
        req.body.translations,
        req.body.questions,
        (results: unknown, error?: unknown) => {
          if (error) {
            log.error("Error in updating survey translation", { error });
            res.sendStatus(500);
          } else {
            res.send(results);
          }
        },
      );
    }
  };
}
