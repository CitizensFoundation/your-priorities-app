import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { create, extract } from "tar";

export async function repack(root: string) {
  const { name, version } = JSON.parse(
    await readFile(join(root, "package.json"), "utf8"),
  );
  const stem = name.replace(/^@/, "").replace("/", "-") + "-" + version;
  if (!/^[a-zA-Z0-9_.+-]+$/.test(stem))
    throw new Error("Invalid package name or version");
  const workspace = await mkdtemp(join(tmpdir(), "yp-pack-"));
  const destination = join(root, stem + "-compiled.tgz");
  try {
    await extract({
      file: join(root, stem + ".tgz"),
      cwd: workspace,
      strict: true,
    });
    const pkg = join(workspace, "package");
    const output = join(pkg, "ts-out");
    // Preserve files already packaged at the root, including src/server.d.ts
    // and the separate live workflow runtime.
    await cp(output, pkg, {
      recursive: true,
      force: false,
    });
    await rm(output, { recursive: true });
    await create({ gzip: true, file: destination, cwd: workspace }, [
      "package",
    ]);
    return destination;
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  console.log("New tarball", await repack(process.cwd()));
}
