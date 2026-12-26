import { parse } from "csv-parse/sync";
import type { Database } from "../../models/types.js";
import type { Endorsement } from "../../models/instances.js";
import {
  type Args,
  integer,
  positiveInt,
  CommandError,
  runCommand,
} from "../command.js";
import { inputText } from "../csvInput.js";
import { createdOrder } from "../reports/csv.js";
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

function keeper(votes: Endorsement[]) {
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
  const { refreshPost, refreshCommunity } =
    await import("../../utils/contentCounters.js");
  return db.sequelize.transaction(async (transaction) => {
    const votes = await db.Endorsement.unscoped().findAll({
      where: { id: [...selected.keys()] },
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
    const remove: Endorsement[] = [];
    // Group before filtering previously processed rows. A retry with
    // --allow-singles must not classify the previous survivor as a single.
    for (const group of buckets(votes, duplicateKey)) {
      const active = group.filter((vote) => !vote.deleted);
      const retain =
        group.length === 1 && allowSingles ? undefined : keeper(active);
      for (const vote of active) if (vote !== retain) remove.push(vote);
    }
    if (!remove.length) return 0;
    const [count] = await db.Endorsement.update(
      { deleted: true },
      { where: { id: remove.map((row) => row.id) }, transaction },
    );
    for (const id of new Set(remove.map((vote) => vote.post_id)))
      if (id !== null) await refreshPost(id, transaction);
    await refreshCommunity(communityId, transaction);
    return count;
  });
}
if (import.meta.main) await runCommand(bulkDeleteDuplicateEndorsmentsFromUrl);
