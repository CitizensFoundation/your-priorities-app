import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { Transaction } from "sequelize";
import type { Database } from "../../src/models/types.js";

/** Hold the first transaction open until PostgreSQL confirms that the
 * competing operation has reached a row it locks. */
export async function overlap(
  db: Database,
  first: (transaction: Transaction) => Promise<unknown>,
  second: () => Promise<unknown>,
  whileBlocked?: (transaction: Transaction) => Promise<unknown>,
) {
  let pending: Promise<unknown> | undefined;
  try {
    await db.sequelize.transaction(async (transaction) => {
      await first(transaction);
      pending = second();
      await waitForBlock(db, transaction, pending);
      await whileBlocked?.(transaction);
    });
  } finally {
    await pending;
  }
}

export async function waitForBlock(
  db: Database,
  transaction: Transaction,
  pending: Promise<unknown>,
) {
  const finished = pending.then(
    () => true,
    () => true,
  );
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const [waiting] = await db.sequelize.query(
      "SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)) LIMIT 1",
      { transaction },
    );
    if (waiting.length) return;
    if (await Promise.race([finished, delay(10, false)]))
      assert.fail("second operation did not wait");
  }
  assert.fail("second operation never reached a shared lock");
}
