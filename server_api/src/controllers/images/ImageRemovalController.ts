import models from "../../models/index.cjs";
import { action } from "../shared/action.js";

export class ImageRemovalController {
  static readonly remove = action("Image", "delete", async (req, res) => {
    await models.Image.removeImageFromCollection(req, res);
  });
}
