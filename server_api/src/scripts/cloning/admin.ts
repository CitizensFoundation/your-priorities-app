import type { Transaction } from "sequelize";
import type { Database } from "../../models/types.js";
import { CommandError, positiveInt } from "../command.js";
import { inputRows } from "../csvInput.js";

export interface AdminScope {
  db: Database;
  transaction: Transaction;
  userId: number;
}
export async function applyRows(
  db: Database,
  actor: string | undefined,
  source: string | undefined,
  width: number,
  change: (scope: AdminScope, row: string[]) => Promise<string | undefined>,
) {
  return applyBatch(db, actor, source, width, async (scope, rows) => {
    const links = [];
    for (const row of rows) {
      const link = await change(scope, row);
      if (link) links.push(link);
    }
    return links;
  });
}

export async function applyBatch(
  db: Database,
  actor: string | undefined,
  source: string | undefined,
  width: number,
  change: (scope: AdminScope, rows: string[][]) => Promise<string[]>,
) {
  const userId = positiveInt(actor, "admin ID");
  const rows = await inputRows(source, width);
  return db.sequelize.transaction(async (transaction) => {
    if (!(await db.User.findByPk(userId, { transaction, attributes: ["id"] })))
      throw new CommandError("Admin user not found");
    return change({ db, transaction, userId }, rows);
  });
}

export async function managedCommunity(
  { db, transaction, userId }: AdminScope,
  id: string,
) {
  const community = await db.Community.findByPk(
    positiveInt(id, "community ID"),
    { transaction, lock: true, attributes: ["id", "configuration"] },
  );
  if (
    !community ||
    !(await community.hasCommunityAdmin(userId, { transaction }))
  )
    throw new CommandError("Community administrator required");
  return community;
}

export async function managedGroup(
  { db, transaction, userId }: AdminScope,
  id: string,
) {
  const group = await db.Group.findByPk(positiveInt(id, "group ID"), {
    transaction,
    lock: true,
    attributes: ["id", "configuration"],
  });
  if (!group || !(await group.hasGroupAdmin(userId, { transaction })))
    throw new CommandError("Group administrator required");
  return group;
}
