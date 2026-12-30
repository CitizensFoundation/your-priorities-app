import type { Editable } from "../../models/queries.js";
import type { Transaction } from "sequelize";
import models from "../../models/index.cjs";
import type { Image, Post } from "../../models/instances.js";
import { hasRemainingCollectionAssociations } from "../../models/imageAssociations.js";
import { completed } from "../../utils/callback.js";
import queue from "../../services/workers/queue.cjs";
import { action } from "../shared/action.js";
import { addAgentFabricUserToSessionIfNeeded } from "../shared/agentSession.js";

async function detach(
  post: Pick<Post, "removePostUserImage">,
  image: Editable<Image, "id">,
  transaction: Transaction,
) {
  await post.removePostUserImage(image.id, { transaction });
  if (
    !(await hasRemainingCollectionAssociations(
      models.Image,
      image.id,
      transaction,
    ))
  )
    await image.update({ deleted: true }, { transaction });
}

function contribute(edit: boolean) {
  return action("Image", edit ? "edit" : "add", async (req, res) => {
    await addAgentFabricUserToSessionIfNeeded(req);
    if (!req.user) return res.sendStatus(401);
    const userId = req.user.id;
    const {
      oldUploadedPostUserImageId: oldId,
      uploadedPostUserImageId: newId,
      photographerName,
      description,
    } = req.body;
    const id = Number(newId || (edit && oldId));
    if (!Number.isSafeInteger(id) || id < 1) return res.sendStatus(404);
    const result = await models.sequelize.transaction(async (transaction) => {
      const post = await models.Post.findByPk(req.params.postId, {
        attributes: ["id", "group_id", "user_id"],
        transaction,
        lock: { level: transaction.LOCK.UPDATE, of: models.Post },
        include: [
          {
            model: models.Group,
            attributes: ["id", "community_id"],
            include: [
              { model: models.Community, attributes: ["id", "domain_id"] },
            ],
          },
        ],
      });
      if (!post) return null;
      const previous = edit
        ? await models.Image.findByPk(oldId, { transaction })
        : null;
      if (edit) {
        if (
          !previous ||
          !(await post.hasPostUserImage(previous, { transaction }))
        )
          return null;
        if (
          previous.user_id !== userId &&
          post.user_id !== userId &&
          !(await post.Group?.hasGroupAdmin(userId, { transaction }))
        )
          return null;
      }
      const image =
        previous?.id === id
          ? previous
          : await models.Image.findOne({
              where: { id, user_id: userId },
              transaction,
            });
      if (!image) return null;
      if (image !== previous)
        await post.addPostUserImage(image, { transaction });
      await image.update(
        { photographer_name: photographerName, description },
        { transaction },
      );
      if (previous && previous !== image)
        await detach(post, previous, transaction);
      return { post, image };
    });
    if (!result) return res.sendStatus(404);
    const { post, image } = result;
    await completed((done) =>
      models.AcActivity.createActivity(
        {
          type: edit
            ? "activity.post.userImage.updated"
            : "activity.post.userImage.new",
          userId: post.user_id,
          domainId: post.Group?.Community?.domain_id ?? req.ypDomain.id,
          groupId: post.group_id,
          postId: post.id,
          imageId: image.id,
          access: models.AcActivity.ACCESS_PUBLIC,
        },
        done,
      ),
    );
    if (!edit)
      queue.add(
        "process-moderation",
        { type: "post-review-and-annotate-images", postId: req.params.postId },
        "medium",
      );
    res.sendStatus(200);
  });
}

export class ImageContributionsController {
  static readonly list = action("Image", "post images", async (req, res) => {
    const post = await models.Post.findByPk(req.params.postId, {
      attributes: ["id"],
    });
    if (!post) return res.send([]);
    res.send(
      await post.getPostUserImages({
        attributes: models.Image.defaultAttributesPublic,
        order: [["created_at", "desc"]],
      }),
    );
  });
  static readonly add = contribute(false);
  static readonly update = contribute(true);

  static readonly remove = action(
    "Image",
    "post image removal",
    async (req, res) => {
      const removed = await models.sequelize.transaction(
        async (transaction) => {
          const post = await models.Post.findByPk(req.params.postId, {
            attributes: ["id"],
            transaction,
            lock: transaction.LOCK.UPDATE,
          });
          const image = await models.Image.findByPk(req.params.imageId, {
            transaction,
          });
          if (
            !post ||
            !image ||
            !(await post.hasPostUserImage(image, { transaction }))
          )
            return false;
          await detach(post, image, transaction);
          return true;
        },
      );
      res.sendStatus(removed ? 200 : 404);
    },
  );
}
