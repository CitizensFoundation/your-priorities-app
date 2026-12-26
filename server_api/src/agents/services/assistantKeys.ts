export const parsePositiveInteger = (value: unknown): number | null => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = typeof value === "string" ? value.trim() : value;
  if (normalized === "") return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
};

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );

export const buildAssistantMemoryRedisKey = (
  domainValue: unknown,
  clientMemoryUuid: unknown
): string | null => {
  const domainId = parsePositiveInteger(domainValue);
  if (!domainId || !isUuid(clientMemoryUuid)) return null;
  return `assistant:${domainId}:${clientMemoryUuid}`;
};
