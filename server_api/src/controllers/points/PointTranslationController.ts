import models from "../../models/index.cjs";
import { type ApiHandler } from "../../httpTypes.js";
import { sendPointOrError } from "./responses.js";

export class PointTranslationController {
  static readonly text: ApiHandler = function (req, res) {
    if (
      typeof req.query.textType === "string" &&
      req.query.textType.indexOf("point") > -1
    ) {
      models.Point.findOne({
        where: {
          id: req.params.id,
        },
        order: [[models.PointRevision, "created_at", "asc"]],
        attributes: ["id", "public_data"],
        include: [
          {
            model: models.PointRevision,
            attributes: ["id", "content"],
          },
        ],
      })
        .then(function (point) {
          if (point) {
            models.AcTranslationCache.getTranslation(
              req,
              point,
              function (error, translation) {
                if (error) {
                  sendPointOrError(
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
            sendPointOrError(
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
          sendPointOrError(res, null, "translated", req.user, error);
        });
    } else {
      sendPointOrError(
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
