import { CommandError, runCommand } from "../../../scripts/command.js";

export async function importAll(onlyUpdatePosts = false) {
  const { collections, configured, importCollection } =
    await import("./manager.js");
  if (!configured())
    throw new CommandError(
      "Set AC_ANALYTICS_BASE_URL, AC_ANALYTICS_CLUSTER_ID and AC_ANALYTICS_KEY before importing.",
    );
  if (onlyUpdatePosts) return importCollection("posts");
  for (const collection of collections) await importCollection(collection);
}

if (import.meta.main)
  await runCommand((_db, args) => importAll(args[0] === "onlyUpdatePosts"));
