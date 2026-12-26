import { readdir, readFile } from "node:fs/promises";
import { join, basename } from "node:path";
import { load } from "cheerio";
import { argument, runLocal, type Args } from "./command.js";

async function* htmlFiles(root: string): AsyncGenerator<string> {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const file = join(root, entry.name);
    if (entry.isDirectory() && !/(test|demo|node_modules)/.test(entry.name))
      yield* htmlFiles(file);
    else if (
      entry.isFile() &&
      entry.name.endsWith(".html") &&
      !entry.name.includes("-container-")
    )
      yield file;
  }
}

export async function findUnusedClientImports([directory]: Args) {
  const unused: { file: string; href: string }[] = [];
  for await (const file of htmlFiles(
    argument(directory, "HTML source directory"),
  )) {
    const page = load(await readFile(file, "utf8"));
    for (const link of page('link[rel="import"][href]').toArray()) {
      const href = page(link).attr("href");
      if (
        !href?.endsWith(".html") ||
        /iron-flex-layout|behavior|polymer\.html|yp-app-icons|app-helpers/.test(
          href,
        )
      )
        continue;
      const tag = basename(href, ".html");
      if (/^[a-z][a-z0-9-]*$/i.test(tag) && !page(tag).length)
        unused.push({ file, href });
    }
  }
  return unused;
}
if (import.meta.main)
  await runLocal(async (args) => {
    console.log(JSON.stringify(await findUnusedClientImports(args), null, 2));
  });
