/** Accept the provider's placeholder username for password-only connections. */
export function normalizeRedisUrl(url: string) {
  return url.replace(/^redis:\/\/h:/, "redis://:");
}
