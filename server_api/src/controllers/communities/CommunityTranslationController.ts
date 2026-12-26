import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import translation_helpersModule from "../../services/utils/translation_helpers.cjs";
const { getTranslatedTextsForCommunity, updateTranslationForCommunity } =
  translation_helpersModule;
import { sendCommunityOrError } from "./responses.js";

export class CommunityTranslationController {
  static readonly text: ApiHandler = function (req, res) {
    if (
      typeof req.query.textType === "string" &&
      req.query.textType.indexOf("community") > -1
    ) {
      models.Community.findOne({
        where: {
          id: req.params.id,
        },
        attributes: ["id", "name", "description"],
      })
        .then(function (community) {
          if (community) {
            models.AcTranslationCache.getTranslation(
              req,
              community,
              function (error, translation) {
                if (error) {
                  sendCommunityOrError(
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
            log.info("Community translatedTitle", { context: "translated" });
          } else {
            sendCommunityOrError(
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
          sendCommunityOrError(res, null, "translated", req.user, error);
        });
    } else {
      sendCommunityOrError(
        res,
        req.params.id,
        "translated",
        req.user,
        "Wrong textType or missing textType",
        401,
      );
    }
  };

  static readonly allTexts: ApiHandler = function (req, res) {
    getTranslatedTextsForCommunity(
      req.query.targetLocale,
      req.params.id,
      (results: unknown, error: unknown) => {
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
    updateTranslationForCommunity(
      req.params.id,
      req.body,
      (results: unknown, error: unknown) => {
        if (error) {
          log.error("Error in updating translation", { error });
          res.sendStatus(500);
        } else {
          res.send(results);
        }
      },
    );
  };
}
