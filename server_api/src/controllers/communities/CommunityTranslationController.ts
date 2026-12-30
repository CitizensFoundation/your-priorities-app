import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import { TranslationEditor } from "../shared/TranslationEditor.js";
import { sendCommunityOrError } from "./responses.js";

const editor = new TranslationEditor("community");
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

  static readonly allTexts = editor.allTexts;
  static readonly update = editor.update;
}
