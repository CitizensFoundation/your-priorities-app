import type { Transaction } from "sequelize";
import {
  administersGroup,
  isAuthenticated,
} from "../../authorization/access.js";
import models from "../../models/index.cjs";
import {
  lockMoveLocation,
  lockMovePoints,
  PostMoves,
} from "../../services/engine/posts/movePost.js";
import {
  ContentChanged,
  withStableContent,
} from "../../utils/contentSelection.js";
import { positiveDbId } from "../../utils/is_valid_db_id.js";
import { action } from "./action.js";

type Source = "Group" | "Post";

async function move(
  scope: Source,
  id: number,
  destination: number,
  userId: number,
  transaction: Transaction,
) {
  // PostgreSQL rechecks group_id if a discussion moved while we waited.
  // An individual move must authorize the post's current source.
  const where = scope === "Group" ? { group_id: id } : { id };
  const posts = await models.Post.findAll({
    where,
    attributes: ["id", "group_id", "category_id"],
    order: [["id", "asc"]],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const source = scope === "Group" ? id : posts[0]?.group_id;
  if (!source) return 404;
  await lockMovePoints(
    posts.map((post) => post.id),
    transaction,
  );
  const groups = await models.Group.findAll({
    where: { id: [source, destination] },
    attributes: [
      "id",
      "user_id",
      "is_group_folder",
      "community_id",
      "in_group_folder_id",
    ],
    order: [["id", "asc"]],
    transaction,
    lock: transaction.LOCK.NO_KEY_UPDATE,
  });
  const target = groups.find((group) => group.id === destination);
  if (
    !groups.some((group) => group.id === source) ||
    !target?.community_id ||
    target.is_group_folder
  )
    return 404;
  const location = await lockMoveLocation(
    target.community_id,
    groups,
    transaction,
  );
  if (!location) return 404;
  for (const group of groups)
    if (!(await administersGroup(group, userId, transaction))) return 403;
  if (source === destination) return 200;

  // Locked posts cannot leave. If another post arrived before the group
  // lock, restart from the posts instead of taking locks out of order.
  if (
    scope === "Group" &&
    posts.length !== (await models.Post.count({ where, transaction }))
  )
    throw new ContentChanged();
  const batch = new PostMoves(transaction);
  const to = { group_id: destination, ...location };
  for (const post of posts) await batch.move(post, to);
  await batch.finish();
  return 200;
}

export function discussionMove(scope: Source) {
  return action(
    scope,
    scope === "Group" ? "merge" : "move",
    async (req, res) => {
      if (!req.user || !isAuthenticated(req)) return res.sendStatus(401);
      const userId = req.user.id;
      const id = positiveDbId(req.params.id);
      const destination = positiveDbId(req.params.groupId);
      if (!id || !destination) return res.sendStatus(404);
      try {
        const status = await withStableContent(
          models,
          (transaction) => move(scope, id, destination, userId, transaction),
          new ContentChanged(),
        );
        res.sendStatus(status);
      } catch (error) {
        if (error instanceof ContentChanged) return res.sendStatus(409);
        throw error;
      }
    },
  );
}
