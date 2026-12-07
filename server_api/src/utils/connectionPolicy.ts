import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { isLoopback } from "../liveWorkflows/contracts/loopback.js";

function parseUrl(value: string, name: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`Invalid ${name}`); // A URL parser error can contain the password.
  }
}

function verifiedTls(caFile?: string) {
  return { rejectUnauthorized: true as const, ...(caFile && { ca: readFileSync(caFile) }) };
}

function postgresSsl(host: string, disable: boolean, rootCert?: string) {
  if (!disable) return verifiedTls(rootCert);
  if (!host || !(isLoopback(host) || host.startsWith("/"))) {
    throw new Error("Plaintext PostgreSQL is only supported on loopback or a local Unix socket");
  }
  return false as const;
}

export function developmentPostgresConnection(env = process.env, configuredHost = env.YP_DEV_DATABASE_HOST) {
  const host = (configuredHost || env.PGHOST || "localhost").replace(/^\[(.*)\]$/, "$1");
  return { host, ssl: postgresSsl(host, isLoopback(host) || host.startsWith("/"), env.PGSSLROOTCERT) };
}

// Parse the address once. Passing the original URI to pg or Sequelize lets its
// query parameters replace the TLS object (including hostname verification).
export function postgresConfig(value: string, env = process.env) {
  // WHATWG rejects userinfo followed by an empty host. pg accepts it when
  // the query supplies the host (commonly a Unix socket directory).
  const emptyAuthority = /^(postgres(?:ql)?:\/\/[^/?#@]*@)(?=\/)/i;
  const needsQueryHost = emptyAuthority.test(value);
  const url = parseUrl(value.replace(emptyAuthority, "$1socket.invalid"), "DATABASE_URL");
  if (needsQueryHost && !url.searchParams.get("host")) throw new Error("DATABASE_URL requires a host");
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid PostgreSQL protocol");
  const query = url.searchParams;
  const mode = query.get("sslmode");
  if (mode && !["disable", "prefer", "require", "verify-ca", "verify-full"].includes(mode)) {
    throw new Error("Unsupported PostgreSQL sslmode");
  }
  const sslFlag = query.get("ssl");
  if (sslFlag && !["0", "1", "false", "true"].includes(sslFlag)) throw new Error("Invalid PostgreSQL ssl option");
  const host = (query.get("host") || decodeURIComponent(url.hostname)).replace(/^\[(.*)\]$/, "$1");
  if (!host) throw new Error("DATABASE_URL requires a host");
  const localOnly = /^(1|true|yes|on)$/i.test(env.DISABLE_PG_SSL ?? "") || mode === "disable" || sslFlag === "0" || sslFlag === "false";
  const tls = postgresSsl(host, localOnly, query.get("sslrootcert") || env.PGSSLROOTCERT);
  const ssl = tls && {
    ...tls,
    ...(query.has("sslcert") && { cert: readFileSync(query.get("sslcert")!) }),
    ...(query.has("sslkey") && { key: readFileSync(query.get("sslkey")!) }),
  };
  const port = Number(query.get("port") || url.port || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PostgreSQL port");
  const options: Record<string, string | number | boolean> = {};
  for (const [key, val] of query) {
    if (["host", "port", "ssl", "sslmode", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"].includes(key)) continue;
    if (["connect_timeout", "connectionTimeoutMillis", "query_timeout"].includes(key)) {
      const milliseconds = Number(val) * (key === "connect_timeout" ? 1000 : 1);
      if (!/^\d+$/.test(val) || !Number.isSafeInteger(milliseconds)) throw new Error("Invalid PostgreSQL timeout");
      options[key === "connect_timeout" ? "connectionTimeoutMillis" : key] = milliseconds;
      continue;
    }
    if (key === "binary" || key === "keepAlive") {
      if (!["0", "1", "false", "true"].includes(val)) throw new Error("Invalid PostgreSQL boolean option");
      options[key] = val === "true" || val === "1";
      continue;
    }
    if (!["application_name", "options", "statement_timeout", "lock_timeout",
      "idle_in_transaction_session_timeout", "client_encoding"].includes(key)) {
      throw new Error("Unsupported DATABASE_URL option; configure the connection using supported pg settings");
    }
    options[key] = val;
  }
  return {
    host, port, database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), ...options, ssl,
  };
}

// Maintenance tools with write access require an explicitly selected database or server.
export function hasApplicationDatabase(env = process.env) {
  if (env.NODE_ENV === "production") return Boolean(env.DATABASE_URL);
  return Boolean(env.YP_DEV_DATABASE_NAME || env.PGDATABASE || env.YP_DEV_DATABASE_USERNAME || env.PGUSER ||
    env.YP_DEV_DATABASE_HOST || env.PGHOST || env.YP_DEV_DATABASE_PORT || env.PGPORT);
}

export function applicationPostgresConfig(env = process.env) {
  if (env.NODE_ENV === "production") return postgresConfig(env.DATABASE_URL ?? "", env);
  const port = Number(env.YP_DEV_DATABASE_PORT || env.PGPORT || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PostgreSQL port");
  return {
    database: env.YP_DEV_DATABASE_NAME || env.PGDATABASE,
    user: env.YP_DEV_DATABASE_USERNAME || env.PGUSER,
    password: env.YP_DEV_DATABASE_PASSWORD ?? env.PGPASSWORD,
    port, ...developmentPostgresConnection(env),
  };
}

export function asSequelizeConfig(config: ReturnType<typeof applicationPostgresConfig>) {
  const { user: username, password, host, port, database, ...dialectOptions } = config;
  return { dialect: "postgres" as const, username, password, host, port, database, dialectOptions };
}

export function sequelizePostgresConfig(value: string) {
  return asSequelizeConfig(postgresConfig(value));
}

export function redisOptions(value: string = "redis://localhost:6379", env = process.env) {
  if (value.startsWith("/") && !value.startsWith("//")) {
    const [path, search] = value.split(/\?(.*)/s, 2);
    const query = new URLSearchParams(search);
    const db = query.get("db") ?? "0";
    if (path.includes("\0") || [...query.keys()].some(key => !["db", "username", "password"].includes(key)) ||
        !/^\d+$/.test(db) || !Number.isSafeInteger(Number(db))) throw new Error("Invalid Redis Unix socket options");
    return { path, db: Number(db), username: query.get("username") || undefined, password: query.get("password") || undefined };
  }
  if (value.startsWith("unix://")) {
    const match = /^unix:\/\/(?:([^:@/]*)(?::([^@/]*))?@)?(\/[^?#]+)(?:\?db=(\d+))?$/.exec(value);
    if (!match) throw new Error("Invalid Redis Unix socket URL");
    const db = Number(match[4] || 0);
    if (!Number.isSafeInteger(db)) throw new Error("Invalid Redis database");
    return {
      path: decodeURIComponent(match[3]), db,
      username: decodeURIComponent(match[1] || "") || undefined,
      password: decodeURIComponent(match[2] || "") || undefined,
    };
  }
  const url = parseUrl(value.replace(/^redis:\/\/h:/, "redis://:"), "Redis URL");
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  if (!host || !["redis:", "rediss:"].includes(url.protocol)) throw new Error("Expected a redis:// or rediss:// address");
  if (url.protocol === "redis:" && !isLoopback(host)) throw new Error("Remote Redis requires rediss://");
  if (url.search || url.hash || !/^\/?\d*$/.test(url.pathname)) throw new Error("Invalid Redis address or database");
  const db = Number(url.pathname.slice(1));
  if (!Number.isSafeInteger(db)) throw new Error("Invalid Redis database");
  return {
    host, port: Number(url.port || 6379), db,
    username: decodeURIComponent(url.username) || undefined,
    password: decodeURIComponent(url.password) || undefined,
    ...(url.protocol === "rediss:" && { tls: {
      ...verifiedTls(env.REDIS_CA_FILE), ...(!isIP(host) && { servername: host }),
    } }),
  };
}

// Existing BullMQ workers and media producers used database zero, regardless
// of the URL path. The session/agent clients still honor their own URL paths.
export function queueRedisOptions(value?: string) {
  return { ...redisOptions(value), db: 0 };
}

export function workerQueuePrefix(env = process.env) {
  return env.MAIN_WORKER_QUEUE_NAME || env.MAIN_QUEUE_NAME || env.BULL_PREFIX || "mainYpQueue";
}

export function redisClientOptions(value?: string) {
  const options = redisOptions(value);
  const credentials = { username: options.username, password: options.password, database: options.db };
  if (options.path !== undefined) return { ...credentials, socket: { path: options.path } };
  const { host, port, tls } = options;
  return { ...credentials, socket: tls ? { host, port, tls: true as const, ...tls } : { host, port } };
}

export function smtpOptions(host: string, port: number, env = process.env) {
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid SMTP host or port");
  const localPlaintext = /^(1|true|yes|on)$/i.test(env.SMTP_ALLOW_PLAINTEXT ?? "");
  if (localPlaintext && !isLoopback(host)) throw new Error("Plaintext SMTP requires a loopback relay");
  return {
    host, port, secure: port === 465, requireTLS: port !== 465 && !localPlaintext,
    tls: verifiedTls(env.SMTP_CA_FILE),
  };
}
