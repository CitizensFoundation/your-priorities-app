// Admin fields identify values with dot-separated paths into JSON data.
export function configValue(source: unknown, path: string) {
  let value = source;
  for (const key of path.split(".")) {
    if (!key || !value || typeof value !== "object" ||
        !Object.prototype.hasOwnProperty.call(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  return undefined;
}
