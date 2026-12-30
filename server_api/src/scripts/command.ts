import type { Database } from "../models/types.js";
import log from "../utils/loggerTs.js";

export type Args = readonly string[];
export class CommandError extends Error {}

export function argument(value: string | undefined, name: string) {
  if (!value?.trim()) throw new CommandError("Missing " + name);
  return value;
}

export function integer(value: string | undefined, name: string) {
  if (
    !value ||
    !/^-?\d+$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  ) {
    throw new CommandError("Invalid " + name);
  }
  return Number(value);
}

export function nonnegative(value: string | undefined, name: string) {
  const n = integer(value, name);
  if (n < 0) throw new CommandError("Invalid " + name);
  return n;
}

export function positiveInt(value: string | undefined, name: string) {
  const n = integer(value, name);
  if (n <= 0) throw new CommandError("Invalid " + name);
  return n;
}

// Local filesystem and queue tools must not initialize Sequelize.
export async function runLocal(command: (args: Args) => Promise<unknown>) {
  try {
    const result = await command(process.argv.slice(2));
    if (result !== undefined) log.info("Command completed", { result });
  } catch (error) {
    // A driver error can contain a query, credentials or the input document.
    log.error(
      error instanceof CommandError ? error.message : "Command failed",
      {
        errorType: error instanceof Error ? error.name : "Unknown",
      },
    );
    process.exitCode = 1;
  }
}

// Importing a command must not start work. Only its entry point owns the pool.
export async function runCommand(
  command: (db: Database, args: Args) => Promise<unknown>,
  beforeConnect?: () => Promise<void>,
) {
  await runLocal(async (args) => {
    await beforeConnect?.();
    const { default: db } = await import("../models/index.cjs");
    try {
      await db.initialization;
      return await command(db, args);
    } finally {
      const { default: queue } = await import("../services/workers/queue.cjs");
      await Promise.all([queue.close(), db.sequelize.close()]);
    }
  });
}

// Data intended for the operator goes to stdout, never through error reporting.
export async function runText(
  report: (db: Database, args: Args) => Promise<string>,
) {
  const level = log.level;
  log.level = "error";
  try {
    await runCommand(async (db, args) => {
      process.stdout.write(await report(db, args));
    });
  } finally {
    log.level = level;
  }
}

export async function runReport(
  report: (db: Database, args: Args) => Promise<unknown>,
) {
  await runText(
    async (db, args) => JSON.stringify(await report(db, args), null, 2) + "\n",
  );
}
