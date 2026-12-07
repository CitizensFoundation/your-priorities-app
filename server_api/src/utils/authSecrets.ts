import { createHash, createHmac, randomBytes } from "node:crypto";

export function sessionSecrets(env = process.env): string[] {
  if (!env.SESSION_SECRET) throw new Error("SESSION_SECRET is required");
  let previous: unknown;
  try {
    previous = JSON.parse(env.SESSION_PREVIOUS_SECRETS ?? "[]");
  } catch {
    throw new Error("SESSION_PREVIOUS_SECRETS must be a JSON array of secrets");
  }
  if (!Array.isArray(previous) || !previous.every(key => typeof key === "string" && key.length > 0)) {
    throw new Error("SESSION_PREVIOUS_SECRETS must be a JSON array of secrets");
  }
  return [...new Set([env.SESSION_SECRET, ...previous as string[]])];
}

const resetLifetime = 30 * 60 * 1000;

export function recoveryKeyId(key: string): string {
  return createHmac("sha256", key).update("yp:password-reset:signer").digest("hex").slice(0, 32);
}

export class RecoveryKeyConfigurationError extends Error {
  constructor() { super("The email worker and API must share their password recovery signing keys"); }
}

export function recoveryOrigin(env = process.env): string {
  const value = env.YP_PASSWORD_RECOVERY_ORIGIN ?? "";
  // Accept an origin only. Reject credentials and URL normalization of paths or backslashes.
  if (/^https:\/\/[^/?#@\\\s]+\/?$/i.test(value)) {
    try { return new URL(value).origin; } catch { /* Use a credential-free diagnostic below. */ }
  }
  throw new Error("Set YP_PASSWORD_RECOVERY_ORIGIN to the approved HTTPS origin for password resets");
}

export function recoveryIssuanceEnabled(env = process.env): boolean {
  if (env.YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED !== "true") return false;
  recoveryOrigin(env);
  return true;
}

function resetToken(userId: number, reference: string, key: string): string {
  return createHmac("sha256", key).update(`yp:password-reset:v1:${userId}:${reference}`).digest("hex");
}

export function passwordResetDigest(token: unknown): string | undefined {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return undefined;
  return "sha256:" + createHash("sha256").update(token).digest("hex");
}

// Queues get the reference. Only the API and the mail worker hold the signing key.
export function issuePasswordReset(userId: number, key: string) {
  const reference = recoveryKeyId(key) + "." + randomBytes(32).toString("hex");
  const digest = passwordResetDigest(resetToken(userId, reference, key))!;
  return { reference, digest, expires: new Date(Date.now() + resetLifetime) };
}

export function passwordResetForDelivery(
  user: { id: number; reset_password_expires: Date | null; reset_password_token: string | null; reset_password_verifier: string | null },
  reference: unknown, keys: string[],
): string | undefined {
  if (!user.reset_password_expires || user.reset_password_expires.getTime() <= Date.now() ||
      user.reset_password_token != null || !user.reset_password_verifier || typeof reference !== "string" ||
      !/^(?:[a-f0-9]{32}\.)?[a-f0-9]{64}$/.test(reference)) return;
  if (reference.includes(".") && !keys.some(key => reference.startsWith(recoveryKeyId(key) + "."))) {
    throw new RecoveryKeyConfigurationError();
  }
  for (const key of keys) {
    const token = resetToken(user.id, reference, key);
    if (passwordResetDigest(token) === user.reset_password_verifier) return token;
  }
}
