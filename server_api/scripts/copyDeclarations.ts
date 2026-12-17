import { copyFileSync, globSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

// Preserve the src/ prefix used by the published package.
const pattern = "src/{utils,controllers,agents,models,services/controllers,services/models}/**/*.d.ts";
for (const source of globSync(pattern)) {
  const destination = join("ts-out", source);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
}
