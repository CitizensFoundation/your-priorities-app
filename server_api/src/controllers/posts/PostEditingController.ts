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

  static readonly move: ApiHandler = async (req, res) => {
    try {
      const group = await models.Group.findByPk(req.params.groupId, {
        attributes: ["id"],
        include: [
          {
            model: models.Community,
            required: true,
            attributes: ["id"],
            include: [
              { model: models.Domain, attributes: ["id"], required: true },
            ],
          },
        ],
      });
      if (!group?.Community?.Domain) return res.sendStatus(404);
      const target = {
        group_id: group.id,
        community_id: group.Community.id,
        domain_id: group.Community.Domain.id,
      };
      const moved = await models.sequelize.transaction(async (transaction) => {
        const post = await models.Post.findByPk(req.params.id, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!post) return false;
        await post.update({ group_id: group.id }, { transaction });
        await models.Point.update(target, {
          where: { post_id: post.id, status: "published" },
          transaction,
        });
        await models.AcActivity.update(target, {
          where: { post_id: post.id },
          transaction,
        });
        return true;
      });
      res.sendStatus(moved ? 200 : 404);
    } catch (error) {
      sendPostOrError(res, null, "move", req.user, error);
    }
  };
}
