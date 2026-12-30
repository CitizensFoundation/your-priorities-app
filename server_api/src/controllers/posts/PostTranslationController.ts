import log from "../../utils/loggerTs.js";
import models from "../../models/index.cjs";
import { resultOf } from "../../utils/callback.js";
import { type ApiHandler } from "../../httpTypes.js";
import { sendPostOrError } from "./responses.js";

export class PostTranslationController {
  static readonly survey: ApiHandler = async (req, res) => {
    const { groupId, targetLanguage } = req.query;
    if (typeof groupId !== "string" || typeof targetLanguage !== "string")
      return res.sendStatus(400);
    try {
      const translations = await Promise.all([
        resultOf<string[]>((done) =>
          models.AcTranslationCache.getSurveyQuestionTranslations(
            groupId,
            targetLanguage,
            done,
          ),
        ),
        resultOf<string[]>((done) =>
          models.AcTranslationCache.getSurveyAnswerTranslations(
            req.params.id,
            targetLanguage,
            done,
          ),
        ),
      ]);
      res.send(translations);
    } catch (error) {
      sendPostOrError(res, null, "translatedSurvey", req.user, error);
    }
  };
  static readonly text: ApiHandler = function (req, res) {
    if (
      typeof req.query.textType === "string" &&
      req.query.textType.indexOf("post") > -1
    ) {
      models.Post.findOne({
        where: {
          id: req.params.id,
        },
        attributes: ["id", "name", "description", "public_data"],
      })
        .then(function (post) {
          if (post) {
            models.AcTranslationCache.getTranslation(
              req,
              post,
              function (error, translation) {
                if (error) {
                  sendPostOrError(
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
          } else {
            sendPostOrError(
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
          sendPostOrError(res, null, "translated", req.user, error);
        });
    } else {
      sendPostOrError(
        res,
        req.params.id,
        "translated",
        req.user,
        "Wrong textType",
        401,
      );
    }
  };

  static readonly status: ApiHandler = function (req, res) {
    if (
      typeof req.query.textType === "string" &&
      req.query.textType.indexOf("statusChangeContent") > -1
    ) {
      models.PostStatusChange.findOne({
        where: {
          id: req.params.statusId,
          post_id: req.params.id,
        },
        attributes: ["id", "content"],
      })
        .then(function (change) {
          if (change) {
            models.AcTranslationCache.getTranslation(
              req,
              change,
              function (error, translation) {
                if (error) {
                  sendPostOrError(
                    res,
                    req.params.id,
                    "translatedStatusText",
                    req.user,
                    error,
                    500,
                  );
                } else {
                  res.send(translation);
                }
              },
            );
            log.info("Post Status Change translatedStatusText", {
              context: "view",
            });
          } else {
            sendPostOrError(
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
          sendPostOrError(res, null, "translated", req.user, error);
        });
    } else {
      sendPostOrError(
        res,
        req.params.id,
        "translated",
        req.user,
        "Wrong textType",
        401,
      );
    }
  };
}
