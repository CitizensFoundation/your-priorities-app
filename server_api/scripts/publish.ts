import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline/promises";
import { repack } from "./repack.js";

const local = "http://localhost:4873";
const publicRegistry = "https://registry.npmjs.org/";

export function publishArgs(tarball: string, registry: string, otp?: string) {
  const args = ["publish", tarball, "--registry", registry];
  if (registry === local) return args;
  if (registry !== publicRegistry || !otp?.trim())
    throw new Error("Expected the npm registry and a one-time password");
  return [...args, "--access", "public", "--otp=" + otp.trim()];
}

if (import.meta.main) {
  const registry = process.argv[2];
  if (registry !== local && registry !== publicRegistry)
    throw new Error("Specify the local or public npm registry");
  const tarball = await repack(process.cwd());
  let otp: string | undefined;
  if (registry === publicRegistry) {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      otp = await prompt.question("Enter OTP > ");
    } finally {
      prompt.close();
    }
  }
  const child = spawn("npm", publishArgs(tarball, registry, otp), {
    stdio: "inherit",
  });
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error("npm publish failed");
}
