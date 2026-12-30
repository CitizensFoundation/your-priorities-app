import { lstatSync, readdirSync, unlinkSync } from "node:fs";
import { join, relative } from "node:path";

const keep = new Set([
  "app.d.ts",
  "server.d.ts",
  join("services", "llms", "baseChatBot.d.ts"),
  join("services", "llms", "llmTranslation.d.ts"),
  join("services", "engine", "allOurIdeas", "aiHelper.d.ts"),
  join("services", "engine", "allOurIdeas", "iconGenerator.d.ts"),
  join("services", "engine", "allOurIdeas", "explainAnswerAssistant.d.ts"),
  join("utils", "loggerTs.d.ts"),
  join("utils", "ypLanguages.d.ts"),
  join("services", "utils", "updateAllLocalesFromEn.d.ts"),
  join("services", "utils", "updateLocaleFolders.d.ts"),
]);

// Optional manual packaging step. Never follow links out of the build tree.
export function pruneDeclarations(root: string) {
  if (!lstatSync(root).isDirectory())
    throw new Error("Expected a build directory");
  const removed: string[] = [];
  function visit(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (
        entry.isFile() &&
        /(?:\.d\.c?ts|\.(?:c?js|cts)\.map)$/.test(entry.name) &&
        !keep.has(relative(root, file))
      ) {
        unlinkSync(file);
        removed.push(relative(root, file));
      }
    }
  }
  visit(root);
  return removed;
}

if (import.meta.main) {
  for (const file of pruneDeclarations("./ts-out"))
    console.log("Deleted", file);
}
