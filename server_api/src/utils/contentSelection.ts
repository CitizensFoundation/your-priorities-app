import { Op, type LOCK, type Transaction, type WhereOptions } from "sequelize";
import type { Attributes } from "../models/attributes.js";
import type { Database } from "../models/types.js";

export class ContentChanged extends Error {}
export type CollectionLock = LOCK.SHARE | LOCK.NO_KEY_UPDATE;

// Older ordinary groups can have a null flag. Only true denotes a folder.
export const ordinaryGroup: { is_group_folder: { [Op.not]: true } } = {
  is_group_folder: { [Op.not]: true },
};

// A moderator's decision ends the pending state, even if it leaves the
// status blocked. Older ideas rely on their group's current review setting.
export function pendingIdea(
  ideaType: number,
  legacyGroup: NonNullable<WhereOptions<Attributes["Post"]>>,
): NonNullable<WhereOptions<Attributes["Post"]>> {
  const selection = {
    status: "blocked",
    content_type: ideaType,
    status_changed_at: null,
    [Op.or]: [
      { data: { [Op.contains]: { submittedBlocked: true } } },
      legacyGroup,
    ],
  };
  return selection;
}

// Callers must also match the parent post. Older replies can lack their
// own group key, but a different explicit group must never be counted.
export function replyGroup(
  group_id: number,
): NonNullable<WhereOptions<Attributes["Point"]>> {
  return { [Op.or]: [{ group_id }, { group_id: null }] };
}

// Some activities and ratings refer to a discussion only through a reply.
// A point key must never override a different explicit post key.
export function discussionLinks(
  post_id: number | number[],
  point_id: number[],
) {
  return [{ post_id }, { post_id: null, point_id }];
}

// A group owns both the replies to its posts and standalone news threads.
export function groupPointScope(
  groupIds: number[],
  postIds: number[],
): NonNullable<WhereOptions<Attributes["Point"]>> {
  return {
    [Op.or]: [{ post_id: postIds }, { post_id: null, group_id: groupIds }],
  };
}

/** Each attempt must run in a fresh transaction or savepoint so a retry
 * releases the previous selection's locks before taking any new ones. */
export async function retrySelection<T>(
  run: () => Promise<T>,
  exhausted = new Error("Content kept changing while acquiring locks"),
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof ContentChanged)) throw error;
    }
  }
  throw exhausted;
}

export function withStableContent<T>(
  db: Database,
  run: (transaction: Transaction) => Promise<T>,
  exhausted?: Error,
) {
  return retrySelection(() => db.sequelize.transaction(run), exhausted);
}

/** Select the groups first so the caller can lock discussions before their
 * parents. Once locked, verify ownership and check for incoming groups too. */
export async function selectCommunityGroups(
  db: Database,
  community_id: number | number[],
  transaction: Transaction,
) {
  const selection = {
    where: { community_id },
    attributes: ["id", "community_id", "is_group_folder"] as const,
    order: [["id", "asc"]] as const,
    transaction,
  };
  const groups = await db.Group.findAll(selection);
  const ids = groups.map((group) => group.id);
  async function lock(level: CollectionLock = transaction.LOCK.NO_KEY_UPDATE) {
    // Match membership recounts and post moves. Lock ordinary groups in
    // ID order, then their folders from the leaves up, then the community.
    const ordinary = groups.filter((group) => !group.is_group_folder);
    const locked = await db.Group.findAll({
      ...selection,
      raw: true,
      where: {
        community_id,
        id: ordinary.map((group) => group.id),
        ...ordinaryGroup,
      },
      lock: level,
    });
    if (locked.length !== ordinary.length) throw new ContentChanged();
    const folders = await lockSelectedFolders(level);
    // A community may already have been soft-deleted by the initiator.
    await db.Community.unscoped().findAll({
      where: { id: community_id },
      attributes: ["id"],
      order: [["id", "asc"]],
      lock: level,
      transaction,
    });
    await verify();
    return { ordinary, folders };
  }
  async function lockSelectedFolders(level: CollectionLock) {
    const folders = groups.filter((group) => group.is_group_folder);
    if (!folders.length) return [];
    const { InvalidGroupFolder, lockFolders } =
      await import("./groupFolderCounters.js");
    try {
      return await lockFolders(folders, transaction, level);
    } catch (error) {
      // A folder can have left this selection during the discussion
      // scan. Retry that case, but surface a genuinely invalid path.
      if (error instanceof InvalidGroupFolder) await verify();
      throw error;
    }
  }
  async function verify() {
    const current = await db.Group.findAll({ ...selection, raw: true });
    if (
      current.length !== groups.length ||
      current.some(
        (group, i) =>
          group.id !== groups[i].id ||
          group.community_id !== groups[i].community_id ||
          group.is_group_folder !== groups[i].is_group_folder,
      )
    )
      throw new ContentChanged();
  }
  return { ids, groups, lock };
}
