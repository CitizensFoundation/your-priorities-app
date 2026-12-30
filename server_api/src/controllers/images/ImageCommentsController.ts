import models from "../../models/index.cjs";
import { action } from "../shared/action.js";
import { completed } from "../../utils/callback.js";

export class ImageCommentsController {
  static readonly list = action("Image", "comments", async (req, res) => {
    res.send(
      await models.Point.findAll({
        where: { image_id: req.params.imageId },
        order: [
          ["created_at", "asc"],
          [
            models.PointRevision,
            models.User,
            { model: models.Image, as: "UserProfileImages" },
            "created_at",
            "asc",
          ],
        ],
        include: [
          {
            model: models.PointRevision,
            attributes: models.PointRevision.defaultAttributesPublic,
            include: [
              {
                model: models.User,
                attributes: models.User.defaultAttributesWithSocialMediaPublic,
                include: [
                  {
                    model: models.Image,
                    as: "UserProfileImages",
                    required: false,
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
  });
  static readonly count = action(
    "Image",
    "comments count",
    async (req, res) => {
      res.send({
        count: await models.Point.count({
          where: { image_id: req.params.imageId },
        }),
      });
    },
  );
  static readonly add = action("Image", "comment", async (req, res) => {
    await completed((done) =>
      models.Point.createComment(
        req,
        { image_id: req.params.imageId, comment: req.body.comment },
        done,
      ),
    );
    res.sendStatus(200);
  });
}
