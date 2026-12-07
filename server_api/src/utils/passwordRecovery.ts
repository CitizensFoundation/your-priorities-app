import type { Request } from "express";
import { Model, Op, type ModelStatic, type WhereAttributeHash } from "sequelize";

interface RecoveryUser extends Model {
  id: number;
  encrypted_password: string;
  createPasswordHash(password: string): void;
}

export function pendingReset(digest: string): WhereAttributeHash {
  return { reset_password_verifier: digest, reset_password_token: null, reset_password_expires: { [Op.gt]: new Date() } };
}

export async function consumePasswordReset(User: ModelStatic<RecoveryUser>, digest: string, password: string) {
  const user = await User.findOne({
    where: pendingReset(digest), attributes: ["id", "email"], logging: false,
  });
  if (!user) return;
  user.createPasswordHash(password);
  // Check the digest and expiry again inside the write, including after a concurrent update.
  const [changed] = await User.update({
    encrypted_password: user.encrypted_password, legacy_passwords_disabled: true,
    reset_password_verifier: null, reset_password_token: null, reset_password_expires: null,
  }, { where: { id: user.id, ...pendingReset(digest) }, logging: false });
  return changed === 1 ? user : undefined;
}


// Browser requests that carry a bearer token may establish a logged-in session.
export function acceptsRecoveryJson(req: Request): boolean {
  if (!req.is("application/json") || !req.body || typeof req.body !== "object" || Array.isArray(req.body)) return false;
  return acceptsRecoveryOrigin(req);
}

export function acceptsRecoveryOrigin(req: Request): boolean {
  const site = req.get("Sec-Fetch-Site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.get("Origin");
  if (origin === undefined) return true; // Non-browser JSON API clients.
  try {
    return origin === new URL(`${req.protocol}://${req.get("host")}`).origin;
  } catch {
    return false;
  }
}
