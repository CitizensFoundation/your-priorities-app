// Unit tests run in separate processes. Import this before any application model.
// Disable startup side effects even when a developer has set up their own DB.
for (const name of [
  "FORCE_DB_SYNC",
  "FORCE_DB_INDEX_SYNC",
  "AIRBRAKE_PROJECT_ID",
  "PS_TEMP_AGENTS_FABRIC_GROUP_API_KEY",
  "PSQL_DB_NAME",
  "REDIS_WORKER_URL",
  "REDIS_URL",
])
  delete process.env[name];
Object.assign(process.env, {
  NODE_ENV: "test",
  SKIP_INDEX_HTML_CACHE: "1",
  WINSTON_LOG_LEVEL: "none",
  S3_BUCKET: "offline-tests",
  AWS_EC2_METADATA_DISABLED: "true",
  YP_DEV_DATABASE_HOST: "/nonexistent/yp-offline-tests",
  DB_HOST: "/nonexistent/yp-offline-tests",
  YP_DEV_DATABASE_NAME: "yp_offline_test",
  DB_POOL_MIN: "0",
  DB_POOL_MAX: "1",
});
export {};
