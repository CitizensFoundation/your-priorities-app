import { parse } from "csv-parse/sync";
import type { Database } from "../../models/types.js";
import type { User } from "../../models/instances.js";
import {
  type Args,
  integer,
  positiveInt,
  CommandError,
  runCommand,
} from "../command.js";
import { withStableContent } from "../contentSelection.js";
import { inputText } from "../csvInput.js";
import { createdOrder } from "../reports/csv.js";
import { inGroup } from "../reports/scope.js";
import { buckets, duplicateKey, postScope } from "./grouping.js";

function selection(text: string) {
  // Historic reports used shorter section headings and could list an
  // endorsement in both sections. Each actual data row has twelve fields.
  const rows: string[][] = parse(text, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
  const selected = new Map<number, string[]>();
  for (const row of rows) {
    if (row[0]?.trim()) continue;
    if (row.length !== 12) throw new CommandError("Malformed endorsement row");
    const id = positiveInt(row[1], "endorsement ID");
    const prior = selected.get(id);
    if (prior && prior.some((value, i) => value !== row[i]))
      throw new CommandError("Conflicting rows for one endorsement");
    selected.set(id, row);
  }
  return selected;
}

function keeper<
  T extends { User?: Pick<User, "email" | "profile_data"> | null },
>(votes: T[]) {
  // Prefer the earliest registered voter, or keep the latest anonymous vote.
  return (
    votes.find(
      (v) =>
        v.User?.email &&
        !v.User.profile_data?.isAnonymousUser &&
        !v.User.email.includes("_anonymous@citizens.i"),
    ) ?? votes.at(-1)
  );
}

function matches(value: string, text: string) {
  return (
    text === value ||
    (/^[\t\n\r]|^\s*[=+\-@]/.test(value) && text === "'" + value)
  );
}

export async function bulkDeleteDuplicateEndorsmentsFromUrl(
  db: Database,
  [value, source, singles]: Args,
) {
  const communityId = positiveInt(value, "community ID");
  const allowSingles =
    singles === "true" ||
    singles === "--allow-singles" ||
    singles === "allowDeletingSingles";
  if (singles !== undefined && !allowSingles && singles !== "false")
    throw new CommandError("Use --allow-singles to remove single votes");
  const selected = selection(await inputText(source));
  if (!selected.size) return 0;
  const postIds = [
    ...new Set(
      Array.from(selected.values(), (row) => positiveInt(row[9], "post ID")),
    ),
  ];
  const {
    refreshPost,
    lockRecountGroups,
    verifyRecountGroups,
    refreshCommunityGroups,
  } = await import("../../utils/contentCounters.js");
  return withStableContent(db, async (transaction) => {
    // Match the HTTP voting order. Only lock parents in the requested
    // community, then recheck every CSV detail against the locked votes.
    const parents = await db.Post.findAll({
      attributes: ["id", "group_id"],
      where: { id: postIds },
      include: [inGroup(db, { communityId })],
      order: [["id", "asc"]],
      transaction,
      lock: { level: transaction.LOCK.UPDATE, of: db.Post },
    });
    if (parents.length !== postIds.length)
      throw new CommandError("Missing vote or vote outside selected community");
    const votes = await db.Endorsement.unscoped().findAll({
      where: { id: [...selected.keys()], post_id: postIds },
      order: createdOrder,
      transaction,
      lock: { level: transaction.LOCK.UPDATE, of: db.Endorsement },
      include: [
        postScope(db, String(communityId)),
        {
          model: db.User,
          attributes: ["email", "profile_data"],
          required: false,
        },
      ],
    });
    if (votes.length !== selected.size)
      throw new CommandError("Missing vote or vote outside selected community");
    for (const vote of votes) {
      const row = selected.get(vote.id)!;
      if (
        vote.post_id !== positiveInt(row[9], "post ID") ||
        vote.value !== integer(row[2], "vote value") ||
        String(vote.user_id ?? "") !== row[7] ||
        !matches(vote.ip_address, row[6]) ||
        !matches(vote.user_agent, row[11])
      ) {
        throw new CommandError("Stale or mismatched endorsement details");
      }
    }
    const remove: typeof votes = [];
    // Group before filtering previously processed rows. A retry with
    // --allow-singles must not classify the previous survivor as a single.
    for (const group of buckets(votes, duplicateKey)) {
      const active = group.filter((vote) => !vote.deleted);
      const retain =
        group.length === 1 && allowSingles ? undefined : keeper(active);
      for (const vote of active) if (vote !== retain) remove.push(vote);
    }
    if (!remove.length) return 0;
    // The post locks pin group_id, but a group can still change community.
    // Lock the owners together with the other groups we will recount.
    const owners = new Set<number>();
    for (const post of parents) {
      if (!post.group_id) throw new CommandError("Missing vote group");
      owners.add(post.group_id);
    }
    const ordinary = await lockRecountGroups(communityId, transaction, {
      owners,
      changed: new CommandError("Vote group changed community"),
    });

    const community = await db.Community.findByPk(communityId, {
      attributes: ["id", "configuration"],
      lock: transaction.LOCK.NO_KEY_UPDATE,
      transaction,
    });
    if (!community) throw new CommandError("Community not found");
    await verifyRecountGroups(communityId, ordinary, transaction);

    const [count] = await db.Endorsement.update(
      { deleted: true },
      { where: { id: remove.map((row) => row.id) }, transaction },
    );
    for (const id of new Set(remove.map((vote) => vote.post_id)))
      if (id !== null) await refreshPost(id, transaction);
    await refreshCommunityGroups(
      [{ community, groups: ordinary }],
      transaction,
    );
    return count;
  });
}
if (import.meta.main) await runCommand(bulkDeleteDuplicateEndorsmentsFromUrl);
