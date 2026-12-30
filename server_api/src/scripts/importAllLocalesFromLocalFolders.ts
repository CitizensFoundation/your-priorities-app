import {
  mkdir,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
  stat,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { argument, CommandError, runLocal, type Args } from "./command.js";

export async function importAllLocalesFromLocalFolders([
  input,
  repository,
]: Args) {
  const folder = join(argument(input, "import directory"), "clientApp");
  const root = argument(repository, "repository directory");
  const modern = join(root, "webApps/client"),
    legacy = join(root, "client_app");
  const client = (await stat(modern).catch(() => null))?.isDirectory()
    ? modern
    : legacy;
  if (!(await stat(client).catch(() => null))?.isDirectory())
    throw new CommandError("Client directory not found");
  const entries = [];
  for (const file of await readdir(folder, { withFileTypes: true })) {
    if (!file.isFile()) continue;
    const match = /^client-app_([a-zA-Z0-9]+(?:[-_][a-zA-Z0-9]+)*)\.json$/.exec(
      file.name,
    );
    if (!match) continue;
    const data = await readFile(join(folder, file.name), "utf8");
    const parsed: unknown = JSON.parse(data.replace(/^\ufeff/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new CommandError("Expected a JSON translation object");
    entries.push({ locale: match[1], data });
  }
  if (!entries.length) throw new CommandError("No client-app locale files");
  // Verify the full input first. Replace each destination without deleting the
  // previous translation if writing the new file fails.
  for (const { locale, data } of entries) {
    const target = join(client, "locales", locale);
    await mkdir(target, { recursive: true });
    const temp = join(target, ".translation-" + randomUUID());
    try {
      await writeFile(temp, data, { flag: "wx" });
      await rename(temp, join(target, "translation.json"));
    } finally {
      await unlink(temp).catch(() => {});
    }
  }
  return entries.length;
}
if (import.meta.main) await runLocal(importAllLocalesFromLocalFolders);
