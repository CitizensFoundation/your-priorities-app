import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export async function inputFile(t: TestContext, text: string) {
  const root = await mkdtemp(join(tmpdir(), "yp-command-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const name = join(root, "data.csv");
  await writeFile(name, text);
  return name;
}
