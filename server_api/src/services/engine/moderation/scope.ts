import type { Transaction } from "sequelize";
import { z } from "zod";
import models from "../../../models/index.cjs";
import { refreshCommunityGroups } from "../../../utils/contentCounters.js";
import {
  ContentChanged,
  selectCommunityGroups,
} from "../../../utils/contentSelection.js";
import { refreshLockedFolder } from "../../../utils/groupFolderCounters.js";
import {
  countDomain,
  lockGroupCounters,
} from "../content/membershipCounters.js";
import type { ModerationJob } from "../../workers/jobTypes.js";

const id = z
  .union([z.number(), z.string().regex(/^[0-9]+$/)])
  .transform(Number)
  .pipe(z.number().int().positive());
export const moderationSelection = z.object({
  id,
  modelType: z.enum(["point", "post"]),
});
export const moderationAction = z.enum([
  "approve",
  "block",
  "anonymize",
  "delete",
  "clearFlags",
]);
export type Selection = z.infer<typeof moderationSelection>;
export type Action = z.infer<typeof moderationAction>;
const keys = ["groupId", "communityId", "domainId", "userId"] as const;
export type ScopeKey = (typeof keys)[number];
export type Scope = { key: ScopeKey; id: number };
export function getScope(options: Partial<ModerationJob>): Scope {
  const matched = keys.filter((key) => options[key] !== undefined);
  if (matched.length !== 1)
    throw new Error("Expected exactly one moderation scope");
  const key = matched[0];
  return { key, id: id.parse(options[key]) };
}
export function allowed(scope: Scope, action: Action) {
  return (
    scope.key !== "userId" || action === "delete" || action === "anonymize"
  );
}

/** The same required joins scope counts, reads and locked rows for changes. */
export function scopeInclude<
  const U extends readonly ("id" | "email")[],
  const C extends readonly ("id" | "name" | "configuration")[],
>({ key, id }: Scope, user: U, collection: C) {
  if (key === "userId")
    return {
      model: models.User,
      where: { id },
      attributes: user,
      required: true,
    };
  const common = {
    required: true,
    attributes: collection,
  };
  const group = { ...common, model: models.Group };
  if (key === "groupId") return { ...group, where: { id } };
  const community = { ...common, model: models.Community };
  const parent =
    key === "communityId"
      ? { ...community, where: { id } }
      : {
          ...community,
          include: [{ ...common, model: models.Domain, where: { id } }],
        };
  return { ...group, include: [parent] };
}

// Preserve the bulk contributor recount. A historical post may be attached
// directly to a folder, which still has to be locked after ordinary groups.
async function lockBulkRecount(
  communityId: number,
  owners: Set<number>,
  transaction: Transaction,
) {
  const selection = await selectCommunityGroups(
    models,
    communityId,
    transaction,
  );
  const ids = new Set(selection.ids);
  for (const owner of owners) if (!ids.has(owner)) throw new ContentChanged();
  const { ordinary, folders } = await selection.lock();
  const community = await models.Community.findByPk(communityId, {
    attributes: ["id", "configuration", "domain_id"],
    transaction,
  });
  if (!community) throw new ContentChanged();
  return async () => {
    await refreshCommunityGroups(
      [{ community, groups: ordinary }],
      transaction,
    );
    for (const folder of folders)
      await refreshLockedFolder(folder, transaction, false);
    if (community.domain_id)
      await countDomain(community.domain_id, transaction, false);
  };
}

/** The joins used to select discussions can be stale after waiting for
 * their row locks. Pin the current ownership chain in separate statements,
 * from groups up, before scheduling notifications or changing any content. */
export async function lockModerationScope(
  { key, id }: Scope,
  targets: readonly { group_id: number | null; post_id?: number | null }[],
  action: Action,
  bulk: boolean,
  transaction: Transaction,
) {
  if (!targets.length) return;
  // A second "blocked" status can still remove an idea from the pending
  // submission counts when the first explicit decision is recorded.
  const changesContent =
    action === "approve" || action === "block" || action === "delete";
  if (key === "userId" && !changesContent) return;
  const owners = new Set<number>();
  const legacy = new Set<number>();
  for (const { group_id, post_id } of targets) {
    if (!group_id && key === "userId") {
      if (post_id) legacy.add(post_id);
      continue;
    }
    if (!group_id || (key === "groupId" && group_id !== id))
      throw new ContentChanged();
    owners.add(group_id);
  }
  if (legacy.size) {
    // User moderation can select a reply with no group of its own. A move
    // must acquire its point lock before changing the post's location.
    const parents = await models.Post.unscoped().findAll({
      attributes: ["group_id"],
      where: { id: [...legacy], deleted: false },
      transaction,
    });
    for (const parent of parents)
      if (parent.group_id) owners.add(parent.group_id);
  }
  if (bulk && (key === "communityId" || key === "groupId")) {
    const parent =
      key === "communityId"
        ? id
        : (
            await models.Group.findByPk(id, {
              attributes: ["community_id"],
              transaction,
            })
          )?.community_id;
    if (parent) return lockBulkRecount(parent, owners, transaction);
  }

  const counters = changesContent
    ? await lockGroupCounters([...owners], transaction)
    : undefined;
  if (key === "userId") return counters?.refreshContent;
  const lock = {
    transaction,
    lock: counters ? transaction.LOCK.NO_KEY_UPDATE : transaction.LOCK.SHARE,
    order: [["id", "asc"]] as const,
  };
  const groups =
    counters?.selected ??
    (await models.Group.findAll({
      ...lock,
      where: { id: [...owners] },
      attributes: ["id", "community_id"],
    }));
  if (groups.length !== owners.size) throw new ContentChanged();
  if (key === "groupId") {
    // A previously unowned group joined a community during selection.
    if (bulk && groups[0].community_id) throw new ContentChanged();
    return counters?.refreshContent;
  }
  const parents = new Set<number>();
  for (const { community_id } of groups) {
    if (!community_id || (key === "communityId" && community_id !== id))
      throw new ContentChanged();
    parents.add(community_id);
  }
  const communities = await models.Community.findAll({
    ...lock,
    where: { id: [...parents], ...(key === "domainId" && { domain_id: id }) },
    attributes: ["id"],
  });
  if (communities.length !== parents.size) throw new ContentChanged();
  if (
    key === "domainId" &&
    !(await models.Domain.findByPk(id, { ...lock, attributes: ["id"] }))
  )
    throw new ContentChanged();
  return counters?.refreshContent;
}
