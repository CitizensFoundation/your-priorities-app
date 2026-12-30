import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import { loadPostWithScope } from "../posts/scope.js";
import { sendPointOrError } from "./responses.js";

export class PointReportsController {
  static readonly report: ApiHandler = async (req, res) => {
    try {
      const point = await models.Point.findByPk(req.params.id);
      if (!point?.post_id) return res.sendStatus(404);
      const post = await loadPostWithScope(point.post_id);
      if (!post) return res.sendStatus(500);
      await completed((done) => point.report(req, "user", post, done));
      res.sendStatus(200);
    } catch (error) {
      sendPointOrError(res, null, "report", req.user, error);
    }
  };
}
