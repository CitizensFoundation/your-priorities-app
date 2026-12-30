import { discussionMove } from "../shared/discussionMoves.js";
import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import queue from "../../services/workers/queue.cjs";
import { sendPostOrError } from "./responses.js";
import { applyPostForm } from "./settings.js";

export class PostEditingController {
  static readonly update: ApiHandler = async (req, res) => {
    try {
      const post = await models.Post.findByPk(req.params.id);
      if (!post) return res.sendStatus(404);
      applyPostForm(req, post);
      await post.save();
      queue.add(
        "process-similarities",
        { type: "update-collection", postId: post.id },
        "low",
      );
      queue.add(
        "process-moderation",
        { type: "estimate-post-toxicity", postId: post.id },
        "high",
      );
      queue.add(
        "process-moderation",
        { type: "post-review-and-annotate-images", postId: post.id },
        "medium",
      );
      await completed((done) => post.setupImages(req.body, done));
      res.send(post);
    } catch (error) {
      sendPostOrError(res, null, "update", req.user, error);
    }
  };

  static readonly move = discussionMove("Post");
}
