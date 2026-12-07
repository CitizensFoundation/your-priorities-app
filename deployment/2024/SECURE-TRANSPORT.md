# Docker transport and credential rollout

The 2024 Compose files run Nginx and the API on the host network. Nginx terminates TLS and forwards requests to the API on 127.0.0.1:9080. The API image builds the current web client and server from source. The worker image compiles the same server revision. Build all three images for this release.

## Nginx

Set `FULL_HOSTNAME` and supply the certificate chain and matching private key for the served hostnames. Compose mounts the host's `/etc/letsencrypt/live/${FULL_HOSTNAME}/fullchain.pem` and `privkey.pem` read-only. For a different certificate location, set `NGINX_CERTIFICATE_FILE` and `NGINX_PRIVATE_KEY_FILE` to the absolute host paths. Recreate the proxy container after replacing either file so Docker resolves the renewed files.

From the repository root, build and check the actual proxy image. The second command runs a disposable container with a temporary certificate, isolated networking and the shipped Nginx configuration.

```sh
docker build --pull -t yp-nginx:review deployment/2024/webserver_reverse_proxy
sh deployment/2024/webserver_reverse_proxy/test-hybrid-tls.sh yp-nginx:review
```

The check verifies the certificate and hostname, forces the hybrid TLS 1.3 group `X25519MLKEM768`, then reports the negotiated group with normal client defaults. TLS 1.2 remains available to older clients. An installed proxy can also be checked with its own hostname, CA and a hybrid-capable client. Traffic through a CDN requires evidence from each TLS termination point.

## PostgreSQL, Redis and email

| Connection | Operator setting |
| --- | --- |
| PostgreSQL | Use a DNS name or IP address covered by the certificate. For a private CA mount a PEM bundle and set `PGSSLROOTCERT` to its container path. URI `sslrootcert`, `sslcert` and `sslkey` support provider CA and client certificates. Verification also applies to startup migrations, seeding and Policy Synth. |
| Redis | Use `rediss://` for remote `REDIS_URL`, `REDIS_WORKER_URL`, `REDIS_AGENT_URL` and `REDIS_MEMORY_URL`. Set `REDIS_CA_FILE` to a mounted private CA bundle when needed. Credentials and the selected Redis database are preserved. |
| SMTP | SendGrid and remote SMTP submission require verified STARTTLS. Port 465 and Gmail use implicit TLS. Set `SMTP_CA_FILE` for a private relay CA. Replace any previous `SMTP_ACCEPT_INVALID_CERT` configuration with the correct trust root. |
| Local connections | For a same-host PostgreSQL instance use `DISABLE_PG_SSL=true` or `sslmode=disable` with a loopback address or Unix socket. The main BullMQ, audio and video queues retain Redis database 0 across this upgrade. Session and Policy Synth clients use the database selected by their own URL. Redis supports loopback `redis://` and local `unix:///path/to/socket`. For an intentional loopback-only SMTP relay without mandatory STARTTLS set `SMTP_ALLOW_PLAINTEXT=true`. A Docker network service name counts as remote. |

Mount private CA files read-only into **each** API and worker container that uses them. A hostname mismatch, expired certificate or untrusted issuer blocks the connection. Before switching traffic, exercise a database query, a session, a queue job and a recovery email from replicas using the intended provider addresses. In a development checkout, `cd server_api && npm run test:verified-transports` runs the negative-certificate suite using disposable local PostgreSQL, Redis and SMTP fixtures. It needs OpenSSL, PostgreSQL server tools on the `pg_config` path, a TLS-capable `redis-server`, and a non-root account.

## Auðkenni and recovery

Auðkenni supplies the identity used to find the local user account. Application sign-in logs record operations and internal user IDs. National IDs, provider profiles, callback credentials and provider secrets must stay out of logs. Leave `DEBUG_PASSPORT_SSO` disabled. Review existing log retention and any independently configured proxies or tracing services, including Nginx error logs that can attach request lines.

1. Set `YP_PASSWORD_RECOVERY_ORIGIN` to an operator-controlled HTTPS origin that serves both the recovery page and its API, for example `https://accounts.example.org`. Users of every tenant in this pool will open reset links on that host. Set `YP_RECOVERY_QUEUE_POOL_ID` to a stable, unique name for this pool. Give every API and worker serving that pool the same value, BullMQ prefix, `SESSION_SECRET` and `SESSION_PREVIOUS_SECRETS`. Separate Redis deployments sharing PostgreSQL need different pool IDs even if both use `localhost:6379`. Both Docker services read the deployment’s private `.env`. The standalone launchers can source the same values through `YP_SESSION_ENV_FILE`.
2. Leave `YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED=false` during the reader rollout. Pause new requests on any old replicas still receiving recovery traffic. Updated APIs return HTTP 503 with `Retry-After` for new requests during this window. They apply the additive database migration and advertise their signing keys. Workers can start first. Other jobs continue while the recovery consumer waits for a matching API heartbeat. Look for `Password recovery consumer ready` in the worker log.
3. Once all replicas behind the approved origin serve the new recovery page, preparation and submission endpoints, enable `YP_PASSWORD_RECOVERY_ISSUANCE_ENABLED=true` on the issuing APIs. Retire any preview dispatcher that read the outbox without a pool filter before enabling issuance. Request a test email and complete a reset. PostgreSQL stores the verifier separately from the legacy token column. It commits a pending delivery for the intended pool even during a queue outage. The worker generates a bearer link only for a current request. New links last 30 minutes and can be used once. Users holding legacy links should request a fresh email.
4. Before rolling back the readers or changing the pool ID or prefix, disable new issuance and keep compatible readers, workers and keys available for the full 30-minute link lifetime after the last issuance. Confirm pending jobs have drained. If an early preview used an outbox without pool IDs, drain it before upgrading or ask affected users to request another email after cutover. Updated workers leave unassigned records to expire.

For planned session rotation, first distribute the incoming key to every replica in `SESSION_PREVIOUS_SECRETS` (a JSON array) while the old key is still `SESSION_SECRET`. Then move the new key to `SESSION_SECRET` and retain the old key in the array. Active sessions receive a new signature during the overlap. Keep the retiring key through the configured session lifetime and the reset delivery window. Remove it from the APIs first. Workers must retain it for at least 35 minutes after the last API using the old ring stops so they can deliver outstanding requests. Historical log, backup and activity retention is an independent operator task.

After the old API and workers are retired, existing recovery rows can be scrubbed during a maintenance window. These statements affect legacy reset credentials and their private activity payloads.

```sql
BEGIN;
UPDATE users SET reset_password_token = NULL, reset_password_expires = NULL
WHERE reset_password_token ~ '^[0-9a-f]{40}$';

UPDATE ac_activities
SET object = object - 'token',
    actor = jsonb_set(actor, '{user}', jsonb_build_object('id', user_id))
WHERE type = 'activity.password.recovery' AND object ? 'token';
COMMIT;
```

## Before enabling workflows

Rebuild the separate VM bundle with `npm run build:live-workflows` in `server_api` before packaging workflow workers. Remote worker API and broker connections require HTTPS and WSS. Loopback HTTP and WebSocket clients connect directly even when Node’s environment proxy is enabled. The plain HTTP control listener binds to loopback. Use the broker for remote control or a verified HTTPS proxy with an explicit local `YP_LIVE_WORKFLOW_VM_AGENT_CONTROL_PORT`.

Workflow credentials use AES-256-GCM. Keep the existing `YP_LIVE_WORKFLOW_AUTH_ENCRYPTION_KEY` in place during the first rollout. The default `YP_LIVE_WORKFLOW_ENCRYPTION_FORMAT=legacy` writes credentials that the previous release can read. The new release reads both formats.

1. Deploy the new readers on every workflow replica, with the original key still active. A rollback to the previous release is possible during this phase.
2. After the old replicas are retired, set `YP_LIVE_WORKFLOW_ENCRYPTION_FORMAT=v1` on all writers. From this point, roll back only to a release that reads v1.
3. To rotate keys, first put the incoming base64-encoded 32-byte key in every replica's `YP_LIVE_WORKFLOW_PREVIOUS_ENCRYPTION_KEYS` JSON array. Then make it the current key and retain the old key in the array.
4. Run the rotation command in the built API container or the installed API package with its database and key settings.

```sh
npm run rotate:live-workflow-secrets
```

Rotation and startup migrations select the same database as the API. Production uses `DATABASE_URL`. Development uses `YP_DEV_DATABASE_*` with the usual PostgreSQL environment fallbacks. Rotation authenticates and re-encrypts up to 64 account, connector or frozen run credentials per transaction, releasing the workspace lock between pages. Once every writer uses the current key, a repeat run should report zero rewrites. Remove the retiring key from active replicas after this check. Retain keys needed to restore historical backups under the backup retention policy. An installation with workflows disabled and no stored credentials can set its first key before launch.

Auðkenni signs identity information and Google service accounts sign requests to Google. Changing those signature algorithms depends on each provider and its validation libraries. Record the enabled provider, owner, supported algorithms, certificate or key rollover procedure, and staging login result before changing an identity integration.
