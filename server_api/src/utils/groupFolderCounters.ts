import {
  ContentChanged,
  ordinaryGroup,
  retrySelection,
  type CollectionLock,
} from "./contentSelection.js";
import { QueryTypes, type Transaction } from "sequelize";
import models from "../models/index.cjs";
import type { Group } from "../models/instances.js";
import type { Editable } from "../models/queries.js";

type FolderRef = Pick<Group, "id" | "community_id">;
type Child = Pick<Group, "in_group_folder_id" | "community_id">;
const maxFolderDepth = 100;

export class InvalidGroupFolder extends Error {
  constructor(
    message = "Invalid group folder or folder outside target community",
  ) {
    super(message);
  }
}

export function checkFolderDepth(depth: number) {
  if (depth > maxFolderDepth)
    throw new InvalidGroupFolder(
      "Group folder hierarchy exceeds " + maxFolderDepth + " levels",
    );
}

// Every attachment locks its destination path. Once the moving root is
// locked, no new branches can appear below it. Include restorable folders
// and stop as soon as a path would be too deep at the destination.
async function folderHeight(
  root: FolderRef,
  remaining: number,
  transaction: Transaction,
) {
  const [row] = await models.sequelize.query<{ height: number }>(
    `WITH RECURSIVE subtree(id, height) AS (
       SELECT $1::int, 1
       UNION ALL
       SELECT g.id, s.height + 1 FROM groups g
       JOIN subtree s ON g.in_group_folder_id = s.id
       WHERE g.community_id = $2 AND g.is_group_folder AND s.height <= $3
     )
     SELECT MAX(height) AS height FROM subtree`,
    {
      bind: [root.id, root.community_id, remaining],
      type: QueryTypes.SELECT,
      transaction,
    },
  );
  return row.height;
}

// Carry the child's owner to the root, even for multi-community batches.
export function* parentFolders(groups: Iterable<Child>) {
  for (const { in_group_folder_id, community_id } of groups)
    if (in_group_folder_id !== null)
      yield { id: in_group_folder_id, community_id };
}

/** Lock the current and requested paths together. A detach has no destination,
 * but still changes the aggregates on the current path. */
export async function lockFolderAssignment(
  destination: { id: number | null; community_id: Group["community_id"] },
  transaction: Transaction,
  child?: Pick<Group, "id" | "is_group_folder" | "isNewRecord">,
) {
  const { community_id } = destination;
  const moving = child?.isNewRecord ? undefined : child;
  const paths: FolderRef[] = [];
  if (destination.id !== null) paths.push({ id: destination.id, community_id });
  if (moving?.is_group_folder) {
    // Locking the subtree root also discovers its current ancestors.
    paths.push({ id: moving.id, community_id });
  } else if (moving) {
    // Another edit may have committed between the controller read and
    // this lock. Only the locked row tells us which branch loses the group.
    const ordinary = await models.Group.findOne({
      where: { id: moving.id, community_id, ...ordinaryGroup },
      attributes: ["in_group_folder_id", "community_id"],
      lock: transaction.LOCK.NO_KEY_UPDATE,
      transaction,
    });
    if (!ordinary) throw new InvalidGroupFolder();
    paths.push(...parentFolders([ordinary]));
  }
  // Take write locks before reading totals. Two moves sharing a parent
  // must never both hold a shared lock and try to upgrade it.
  const folders = await lockFolders(
    paths,
    transaction,
    moving ? transaction.LOCK.NO_KEY_UPDATE : transaction.LOCK.SHARE,
  );
  const parents = new Map(
    folders.map((folder) => [folder.id, folder.in_group_folder_id]),
  );
  if (moving?.is_group_folder && !parents.has(moving.id))
    throw new InvalidGroupFolder();
  // A deleted parent can be skipped during a recount, but cannot receive
  // new children. Reject a move under the folder's own descendant too.
  let id: number | null = destination.id;
  let depth = 0;
  while (id !== null) {
    const parent = parents.get(id);
    if (id === moving?.id || parent === undefined)
      throw new InvalidGroupFolder();
    id = parent;
    depth++;
  }
  if (destination.id !== null && child?.is_group_folder) {
    const height = moving
      ? await folderHeight(
          { id: moving.id, community_id },
          maxFolderDepth - depth,
          transaction,
        )
      : 1;
    checkFolderDepth(depth + height);
  }
  // The moved subtree keeps its own children. All other locked folders
  // remain in bottom-up order, with shared ancestors appearing once.
  return {
    depth,
    ancestors: moving
      ? folders.filter((folder) => folder.id !== moving.id)
      : [],
  };
}

// Moving content leaves membership unchanged. Only immediate children are
// needed here because their counters already include their subtrees.
const folderContent = `
  SELECT COALESCE(SUM(counter_posts), 0)::int AS counter_posts,
         COALESCE(SUM(counter_points), 0)::int AS counter_points
  FROM groups WHERE in_group_folder_id = $1 AND community_id = $2 AND NOT deleted`;

// Memberships live on each group. Count a shared member just once across
// all descendants when a membership recount is requested.
const folderContentAndMembers = `
  WITH RECURSIVE descendants AS (
    SELECT id, is_group_folder FROM groups
    WHERE in_group_folder_id = $1 AND community_id = $2 AND NOT deleted
    UNION
    SELECT g.id, g.is_group_folder FROM groups g
    JOIN descendants d ON d.is_group_folder AND g.in_group_folder_id = d.id
    WHERE g.community_id = $2 AND NOT g.deleted
  )
  SELECT totals.*,
         (SELECT GREATEST(COUNT(DISTINCT m.user_id), 1)::int
          FROM descendants d
          JOIN "GroupUser" m ON m.group_id = d.id
          JOIN users u ON u.id = m.user_id
          WHERE NOT u.deleted AND u.status = 'active') AS counter_users
  FROM (${folderContent}) totals`;

/** The caller has locked or just inserted the folder in this transaction. */
export async function refreshLockedFolder(
  folder: Editable<Group, "id" | "community_id" | "is_group_folder">,
  transaction: Transaction,
  includeUsers = true,
) {
  if (!folder.is_group_folder || !folder.community_id)
    throw new InvalidGroupFolder();
  const [totals] = await models.sequelize.query<{
    counter_posts: number;
    counter_points: number;
    counter_users?: number;
  }>(includeUsers ? folderContentAndMembers : folderContent, {
    bind: [folder.id, folder.community_id],
    type: QueryTypes.SELECT,
    transaction,
  });
  await folder.update(totals, { transaction });
}

/** Validate every path first. Shared ancestors must be refreshed only once,
 * after all their changed descendants, even for a partial group recount. */
export async function lockFolders(
  folders: Iterable<FolderRef>,
  transaction: Transaction,
  level: CollectionLock = transaction.LOCK.NO_KEY_UPDATE,
) {
  const starts = new Map<number, number>();
  for (const { id, community_id } of folders) {
    if (!community_id || (starts.has(id) && starts.get(id) !== community_id))
      throw new InvalidGroupFolder();
    starts.set(id, community_id);
  }
  if (!starts.size) return [];
  // Retry only the hierarchy scan. The caller may already hold discussion
  // and leaf locks or have applied counter changes in the outer transaction.
  return retrySelection(
    () =>
      models.sequelize.transaction({ transaction }, (savepoint) =>
        lockPaths(starts, savepoint, level),
      ),
    new Error("Folder ancestry kept changing while acquiring locks"),
  );
}

async function lockPaths(
  starts: Map<number, number>,
  transaction: Transaction,
  level: CollectionLock,
) {
  const depths = new Map<number, number>();
  const parents = new Map<number, Child>();
  for (const [start, community_id] of starts) {
    const path = new Set<number>();
    let id: number | null = start;
    while (id && !depths.has(id)) {
      if (path.has(id)) throw new Error("Cycle in group folder hierarchy");
      checkFolderDepth(path.size + 1);
      const folder: (Child & Pick<Group, "is_group_folder">) | null =
        await models.Group.findByPk(id, {
          attributes: ["in_group_folder_id", "community_id", "is_group_folder"],
          raw: true,
          transaction,
        });
      if (!folder) break;
      if (!folder.is_group_folder || folder.community_id !== community_id)
        throw new InvalidGroupFolder();
      path.add(id);
      parents.set(id, folder);
      id = folder.in_group_folder_id;
    }
    if (id && depths.has(id) && parents.get(id)?.community_id !== community_id)
      throw new InvalidGroupFolder();
    let depth = id ? (depths.get(id) ?? 0) : 0;
    checkFolderDepth(depth + path.size);
    for (const folder of [...path].reverse()) depths.set(folder, ++depth);
  }
  const ordered = [...depths].sort(
    ([a, left], [b, right]) => right - left || a - b,
  );
  // Lock before reading any totals so each aggregate sees the previous
  // owner's committed changes. Batch moves lock communities only after this.
  const folders = [];
  for (const [id] of ordered) {
    const expected = parents.get(id);
    if (!expected) throw new InvalidGroupFolder();
    const folder = await models.Group.findOne({
      where: { id, is_group_folder: true, community_id: expected.community_id },
      attributes: [
        "id",
        "in_group_folder_id",
        "community_id",
        "is_group_folder",
      ],
      lock: level,
      transaction,
    });
    if (!folder || folder.in_group_folder_id !== expected.in_group_folder_id) {
      // The old branch lost a child. Refresh it as well as the new path.
      if (expected.in_group_folder_id && expected.community_id)
        starts.set(expected.in_group_folder_id, expected.community_id);
      throw new ContentChanged();
    }
    folders.push(folder);
  }
  return folders;
}

export async function refreshFolders(
  folders: Iterable<FolderRef>,
  transaction: Transaction,
  includeUsers = true,
) {
  for (const folder of await lockFolders(folders, transaction))
    await refreshLockedFolder(folder, transaction, includeUsers);
}
