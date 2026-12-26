import type { Transaction } from "sequelize";
import type { Post } from "../../../models/instances.js";
import models from "../../../models/index.cjs";

export async function movePost(
  post: Post,
  target: { group_id: number; community_id: number; domain_id: number },
  transaction: Transaction,
) {
  await post.update({ group_id: target.group_id }, { transaction });
  await models.Point.update(target, {
    where: { post_id: post.id, status: "published" },
    transaction,
  });
  await models.AcActivity.update(target, {
    where: { post_id: post.id },
    transaction,
  });
}
