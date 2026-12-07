import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { z } from "zod";

export class SecretBox {
  private readonly keys = new Map<string, Buffer>();
  private readonly currentId: string;

  constructor(currentKey: string, previousKeys: readonly string[] = [], readonly writeFormat: "legacy" | "v1" = "legacy") {
    for (const encoded of [currentKey, ...previousKeys]) {
      const key = Buffer.from(encoded, "base64");
      const normalized = encoded.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
      if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== normalized) {
        throw new Error("Workflow encryption keys must be base64 encoded 32-byte keys");
      }
      const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
      this.keys.set(id, key);
    }
    this.currentId = this.keys.keys().next().value!;
  }

  static fromEnv(env = process.env) {
    let retiring: string[];
    try {
      retiring = z.array(z.string()).parse(JSON.parse(env.YP_LIVE_WORKFLOW_PREVIOUS_ENCRYPTION_KEYS ?? "[]"));
    } catch {
      throw new Error("YP_LIVE_WORKFLOW_PREVIOUS_ENCRYPTION_KEYS must be a JSON array of keys");
    }
    const format = env.YP_LIVE_WORKFLOW_ENCRYPTION_FORMAT ?? "legacy";
    if (format !== "legacy" && format !== "v1") throw new Error("YP_LIVE_WORKFLOW_ENCRYPTION_FORMAT must be legacy or v1");
    return new SecretBox(env.YP_LIVE_WORKFLOW_AUTH_ENCRYPTION_KEY ?? "", retiring, format);
  }

  seal(value: unknown, context: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.keys.get(this.currentId)!, iv);
    cipher.setAAD(Buffer.from(this.writeFormat === "legacy" ? context : JSON.stringify(["v1", this.currentId, context])));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
    return this.writeFormat === "legacy" ? payload : `v1.${this.currentId}.${payload}`;
  }

  open<T>(value: string, context: string): T {
    const parts = value.split(".");
    const legacy = parts.length === 1;
    if (!legacy && (parts.length !== 3 || parts[0] !== "v1" || !this.keys.has(parts[1]))) {
      throw new Error("Unrecognized workflow encryption envelope or key");
    }
    const payload = legacy ? value : parts[2];
    const bytes = Buffer.from(payload, "base64");
    if (bytes.length < 29 || bytes.toString("base64") !== payload) throw new Error("Invalid workflow ciphertext");
    const aad = Buffer.from(legacy ? context : JSON.stringify(["v1", parts[1], context]));
    const keys = legacy ? this.keys.values() : [this.keys.get(parts[1])!];
    for (const key of keys) {
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      decipher.setAAD(aad);
      decipher.setAuthTag(bytes.subarray(12, 28));
      let plain: Buffer;
      try {
        plain = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
      } catch {
        continue; // Legacy ciphertext carries no key ID.
      }
      return JSON.parse(plain.toString("utf8")) as T;
    }
    throw new Error("Cannot authenticate workflow credential");
  }

  rewrap(value: string, context: string): string {
    const plain = this.open(value, context);
    return value.startsWith(`v1.${this.currentId}.`) ? value : this.seal(plain, context);
  }
}

export function sameSecret(left: string, right: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(left).digest(),
    createHash("sha256").update(right).digest(),
  );
}
export const hostSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  token: z.string().min(32),
  rootPath: z.string().startsWith("/"),
  image: z.string().default("yp-live-workflow/codex-runtime:1"),
});
export type WorkflowHost = z.infer<typeof hostSchema>;
export class HostDirectory {
  readonly hosts: WorkflowHost[];
  constructor(json = process.env.YP_LIVE_WORKFLOW_HOSTS ?? "[]") {
    this.hosts = z.array(hostSchema).parse(JSON.parse(json));
    if (
      new Set(this.hosts.map((host) => host.id)).size !== this.hosts.length ||
      new Set(this.hosts.map((host) => host.token)).size !== this.hosts.length
    )
      throw new Error("Workflow hosts require unique IDs and credentials");
  }
  get(id: string) {
    const host = this.hosts.find((h) => h.id === id);
    if (!host) throw new Error("Unknown workflow host");
    return host;
  }
  authenticate(header?: string): WorkflowHost | undefined {
    if (!header?.startsWith("Bearer ")) return undefined;
    return this.hosts.find((h) => sameSecret(h.token, header.slice(7)));
  }
}
