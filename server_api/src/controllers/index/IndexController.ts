import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { ApiHandler } from "../../httpTypes.js";
import log from "../../utils/loggerTs.js";
import { renderIndex } from "./siteData.js";

const defaultDir = resolve(import.meta.dirname, "../..");
function indexFile(modern: boolean, dir = defaultDir) {
  return resolve(
    dir,
    "../webAppsDist",
    modern ? "client/dist/index.html" : "old/client/build/bundled/index.html",
  );
}

async function read(file: string) {
  const [data, stats] = await Promise.all([readFile(file, "utf8"), stat(file)]);
  return { data, lastModified: stats.mtime.toUTCString() };
}

// Cache the source template only. Sharing data belongs to the current request.
const cache = new Map<string, ReturnType<typeof read>>();
function template(file: string) {
  const cached = cache.get(file);
  if (cached) return cached;
  const pending = read(file).catch((error) => {
    cache.delete(file);
    throw error;
  });
  cache.set(file, pending);
  return pending;
}

if (!process.env.SKIP_INDEX_HTML_CACHE) {
  for (const modern of [true, false]) {
    void template(indexFile(modern)).catch(() =>
      log.debug("Index template not available for preload", { modern }),
    );
  }
}

export class IndexController {
  static readonly get: ApiHandler = async (req, res) => {
    try {
      const file = req.clientAppPath
        ? resolve(req.clientAppPath, "index.html")
        : indexFile(!!req.useNewVersion, req.dirName);
      const { data, lastModified } = await template(file);
      const html = await renderIndex(data, req);
      res.setHeader("Cache-Control", "no-cache,must-revalidate");
      res.setHeader("Last-Modified", lastModified);
      res.send(html);
    } catch (error) {
      log.error("Could not serve client template", { error });
      res.status(500).send("Server error");
    }
  };
}
