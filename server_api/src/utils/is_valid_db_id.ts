// Preserve the legacy parseInt policy used by non-SPA links and API routes.
export function isValidDbId(dbId: unknown): boolean {
  if (!dbId || (typeof dbId === "string" && dbId.includes("."))) return false;
  try {
    const id = parseInt(String(dbId));
    return id !== 0 && Number.isInteger(id);
  } catch {
    return false;
  }
}

export function positiveDbId(value: unknown) {
  if (typeof value !== "number" && typeof value !== "string") return;
  if (!/^\d+$/.test(String(value))) return;
  const id = Number(value);
  if (id > 0 && Number.isSafeInteger(id)) return id;
}
