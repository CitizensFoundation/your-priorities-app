import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import type { ApiHandler } from "../../httpTypes.js";

export class GroupImagesController {
  static readonly defaultPostImage: ApiHandler = function (req, res) {
    models.Image.findOne({
      where: {
        id: req.params.imageId,
      },
    })
      .then(function (image) {
        if (image?.formats) {
          var formats = JSON.parse(image.formats);
          res.redirect(formats[0]);
        } else {
          res.sendStatus(200);
        }
      })
      .catch(function (error) {
        log.error("Could not get image", {
          err: error,
          context: "post_default_image",
        });
        res.sendStatus(500);
      });
  };
}
