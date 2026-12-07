// Use operation-level logging for routes that carry identity data or one-time credentials.
function requestPath(url: string) {
  if (/^https?:\/\//i.test(url)) {
    try { return new URL(url).pathname; } catch { return "[invalid request]"; }
  }
  return url.split("?", 1)[0];
}

export function authenticationRequest(url: string): boolean {
  const path = requestPath(url);
  return /^\/(?:api\/users\/(?:auth|login|logout|reset|forgot_password|missingEmail|register|register_anonymously|setRegistrationAnswers|get_invite_info|accept_invite)|user\/(?:reset_password|accept\/invite)|authenticate_from_island_is|saml_assertion)(?:\/|$)/i.test(path);
}

export function requestLogPath(url: string): string {
  return authenticationRequest(url) ? "[authentication]" : requestPath(url);
}

// Both current clients and jobs already in Redis may carry a credential in a
// page URL, a referrer, or a separately captured query string.
export function privateActivityLocation(body: {
  url?: unknown; referrer?: unknown; path_name?: unknown; object?: unknown; originalQueryString?: unknown;
} | undefined) {
  if (!body) return false;
  if (typeof body.originalQueryString === "string" && new URLSearchParams(body.originalQueryString).has("token")) return true;
  return [body.url, body.referrer, body.path_name, body.object].some(value => {
    if (typeof value !== "string") return false;
    try {
      const url = new URL(value, "https://activity.invalid");
      return authenticationRequest(url.pathname) || url.searchParams.has("token");
    } catch { return true; }
  });
}

export function checkSsoLogging(env = process.env) {
  if (/^(1|true|yes|on)$/i.test(env.DEBUG_PASSPORT_SSO ?? "")) {
    throw new Error("Disable DEBUG_PASSPORT_SSO before starting the API. It prints private sign-in data.");
  }
}

const privateFields = new Set([
  "sessionid", "session_id", "registration_answers", "ssn", "userssn", "nationalregisterid", "nationalid", "profile", "private_profile_data",
  "reset_password_token", "reset_password_verifier", "reset_password_expires", "encrypted_password", "password", "authorization", "cookie", "invite_link", "invitelink",
  "token", "tokenid", "authid", "clientsecret", "client_secret", "accesstoken", "access_token", "idtoken", "id_token", "refreshtoken", "refresh_token",
]);

// Error messages, stacks and properties can contain SQL, bind values and model instances.
export function logErrorType(error: Error): string {
  const name = error.constructor?.name;
  return typeof name === "string" && /^(?:[A-Za-z][A-Za-z0-9]{0,60})?Error$/.test(name) ? name : "Error";
}

// Apply before all Winston transports, including Airbrake. Keep account IDs for diagnosis.
export function redactAuthMetadata(value: unknown, key: string, seen = new WeakSet<object>()): unknown {
  const field = key.toLowerCase();
  if (privateFields.has(field) || ["stack", "errstack"].includes(field)) return "[redacted]";
  if (typeof value === "function") return undefined; // Do not copy custom serializers into the log entry.
  if (!value || typeof value !== "object") return value;
  if (value instanceof Error) return { name: logErrorType(value) };
  if (["user", "loggedinuser", "userfrom", "touser"].includes(field)) {
    const id = (value as { id?: unknown }).id;
    return typeof id === "number" ? { id } : {};
  }
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return "[omitted]";
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  const result = Array.isArray(value)
    ? value.map(item => redactAuthMetadata(item, "", seen))
    : Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redactAuthMetadata(item, name, seen)]));
  seen.delete(value);
  return result;
}
