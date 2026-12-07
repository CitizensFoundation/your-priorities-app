import { createHash } from "node:crypto";
import { QueryTypes, type Sequelize } from "sequelize";
import { issuePasswordReset, recoveryIssuanceEnabled, recoveryKeyId, RecoveryKeyConfigurationError } from "./authSecrets.js";
import { workerQueuePrefix } from "./connectionPolicy.js";

// Independent Docker networks can use exactly the same Redis hostname or socket.
// Name the Redis deployment explicitly so issuance can also proceed during a Redis outage.
export function recoveryPoolId(env = process.env): string {
  const deployment = env.YP_RECOVERY_QUEUE_POOL_ID?.trim();
  if (!deployment) throw new Error("Set YP_RECOVERY_QUEUE_POOL_ID to a stable name for the worker Redis deployment");
  return createHash("sha256").update(JSON.stringify([deployment, workerQueuePrefix(env)])).digest("hex");
}

// Each API advertises the keys its outstanding requests can need. Keep a
// stopped replica's declaration through the lifetime of its last recovery link.
export async function advertiseRecoveryKeys(db: Sequelize, instance: string, keys: string[], pool = recoveryPoolId()) {
  await db.query(
    `WITH expired AS (DELETE FROM yp_password_recovery_signer WHERE (pool_id = $3 OR pool_id IS NULL) AND instance_id <> $1 AND valid_until <= now())
     INSERT INTO yp_password_recovery_signer (instance_id, key_ids, pool_id, valid_until)
     VALUES ($1, $2, $3, now() + interval '35 minutes')
     ON CONFLICT (instance_id) DO UPDATE SET pool_id = EXCLUDED.pool_id, key_ids = EXCLUDED.key_ids, valid_until = EXCLUDED.valid_until`,
    { bind: [instance, keys.map(recoveryKeyId), pool], logging: false },
  );
}

export async function checkRecoverySigner(db: Sequelize, keys: string[], pool = recoveryPoolId()) {
  const signers = await db.query<{ key_ids: string[] }>(
    "SELECT key_ids FROM yp_password_recovery_signer WHERE pool_id = $1 AND valid_until > now()",
    { bind: [pool], type: QueryTypes.SELECT, logging: false },
  );
  const available = new Set(keys.map(recoveryKeyId));
  if (!signers.length || signers.some(row => row.key_ids.some(id => !available.has(id)))) {
    throw new RecoveryKeyConfigurationError();
  }
}

export async function schedulePasswordRecovery(
  db: Sequelize, email: string, domainId: number, communityId: number | undefined, key: string, privateAccess: number,
  pool = recoveryPoolId(),
) {
  if (!recoveryIssuanceEnabled()) throw new Error("Password recovery issuance is paused");
  const user = await db.models.User.findOne({ attributes: ["id"], where: { email }, logging: false });
  const userId = user?.get("id") as number | undefined;
  const reset = issuePasswordReset(userId ?? 0, key);
  // Run the same statement for every address. Commit the digest, private activity
  // and its delivery record together. The HTTP request never waits for Redis.
  await db.query(
    `WITH recipient AS (
       UPDATE users SET reset_password_verifier = $1, reset_password_token = NULL, reset_password_expires = $2, updated_at = now()
        WHERE id = $3 AND email = $4 AND status = 'active' AND NOT deleted RETURNING id
     ), activity AS (
       INSERT INTO ac_activities
         (type, status, deleted, access, actor, object, user_id, domain_id, community_id, created_at, updated_at)
       SELECT 'activity.password.recovery', 'active', false, $5,
              jsonb_build_object('user', jsonb_build_object('id', id)), $6::jsonb, id, $7, $8, now(), now()
         FROM recipient RETURNING id
     )
     INSERT INTO yp_password_recovery_outbox (activity_id, expires_at, pool_id) SELECT id, $2, $9 FROM activity`,
    { bind: [reset.digest, reset.expires, userId ?? null, email, privateAccess,
        JSON.stringify({ domainId, communityId, reference: reset.reference }), domainId, communityId ?? null, pool], logging: false },
  );
}

export function recoveryJobOptions(jobId: string) {
  return { jobId, attempts: 6, backoff: { type: "exponential", delay: 5000 },
    removeOnComplete: { age: 3600 }, removeOnFail: { age: 86400, count: 1000 } };
}

export async function dispatchRecoveryOutbox(db: Sequelize, enqueue: (id: string) => Promise<unknown>, pool = recoveryPoolId()) {
  await db.query("DELETE FROM yp_password_recovery_outbox WHERE (pool_id = $1 OR pool_id IS NULL) AND expires_at <= now()",
    { bind: [pool], logging: false });
  const pending = await db.query<{ activity_id: string }>(
    "SELECT activity_id FROM yp_password_recovery_outbox WHERE pool_id = $1 AND expires_at > now() ORDER BY activity_id LIMIT 50",
    { bind: [pool], type: QueryTypes.SELECT, logging: false },
  );
  // Stable BullMQ IDs handle concurrent workers and a crash between enqueue
  // and acknowledgement. No database lock or transaction spans a Redis call.
  for (const { activity_id } of pending) {
    await enqueue(activity_id);
    await db.query("DELETE FROM yp_password_recovery_outbox WHERE activity_id = $1 AND pool_id = $2",
      { bind: [activity_id, pool], logging: false });
  }
  return pending.length;
}
