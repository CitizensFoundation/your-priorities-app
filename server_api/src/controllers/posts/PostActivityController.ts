import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import { sendPostOrError } from "./responses.js";

import { loadPostWithScope } from "./scope.js";
export class PostActivityController {
  static readonly remove: ApiHandler = async (req, res) => {
    try {
      const activity = await models.AcActivity.findOne({
        where: { post_id: req.params.postId, id: req.params.activityId },
      });
      if (!activity) return res.sendStatus(404);
      await activity.update({ deleted: true });
      res.send({ activityId: activity.id });
    } catch (error) {
      sendPostOrError(res, null, "delete_activity", req.user, error);
    }
  };
  static readonly report: ApiHandler = async (req, res) => {
    try {
      const post = await loadPostWithScope(req.params.id);
      if (!post) return res.sendStatus(500);
      await completed((done) => post.report(req, "user", done));
      res.sendStatus(200);
    } catch (error) {
      sendPostOrError(res, null, "report", req.user, error);
    }
  };
}
