import log from "../../utils/loggerTs.js";

// Missing checkboxes remain unset on community and domain forms. Some older
// clients send the literal string "false", which still means checked.
export function checked(value: unknown) {
  return value && value !== "";
}

export function jsonSetting(value: unknown, field: string): unknown {
  if (!value) return null;
  try {
    if (typeof value === "string")
      return JSON.parse(value.trim().replace(/[\r\n]/g, ""));
  } catch (error) {
    log.error("Could not parse collection settings", { field, error });
  }
  return null;
}

export function collectionSettings(
  existing: object | null,
  body: Record<string, unknown>,
  toggles: readonly string[],
  text: readonly string[],
  allowLooseEmpty: boolean,
) {
  const configuration: Record<string, unknown> = { ...existing };
  for (const field of toggles) configuration[field] = checked(body[field]);
  for (const field of text) {
    const value = body[field];
    configuration[field] =
      value && (!allowLooseEmpty || value != "") ? value : null;
  }
  configuration.itemViewMode =
    body.itemViewMode === "list" || body.itemViewMode === "grid"
      ? body.itemViewMode
      : null;
  if (checked(body.appHomeScreenIconImageId))
    configuration.appHomeScreenIconImageId = body.appHomeScreenIconImageId;
  configuration.theme = jsonSetting(body.theme, "theme");
  configuration.ltp = jsonSetting(body.ltp, "ltp");
  return configuration;
}
