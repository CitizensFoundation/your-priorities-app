/** Restricted keys can allow inference without granting access to the model catalog. */
export async function checkOpenAiModelAccess(
  key: string,
  modelIds: string[],
  request: typeof fetch = fetch,
) {
  const required = [...new Set(modelIds)];
  const get = async (suffix: string) => {
    try {
      const response = await request("https://api.openai.com/v1/models" + suffix, {
        headers: { Authorization: "Bearer " + key },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return { status: response.status, data: null };
      }
      const data: unknown = await response.json();
      return { status: response.status, data };
    } catch {
      return { status: null, data: null };
    }
  };
  const catalog = await get("");
  const entries = catalog.data && typeof catalog.data === "object" && "data" in catalog.data
    ? catalog.data.data : undefined;
  const listed = new Set(Array.isArray(entries) ? entries.map(entry => entry?.id) : []);
  const missing: string[] = [];
  const unverified: string[] = [];
  let invalidKey = catalog.status === 401;
  for (const id of required) {
    if (invalidKey || listed.has(id)) continue;
    const detail = await get("/" + encodeURIComponent(id));
    if (detail.status === 401) invalidKey = true;
    else if (detail.status === 404 && Array.isArray(entries)) missing.push(id);
    else if (!detail.data || typeof detail.data !== "object" || !("id" in detail.data) || detail.data.id !== id)
      unverified.push(id);
  }
  return { required, invalidKey, missing, unverified };
}
