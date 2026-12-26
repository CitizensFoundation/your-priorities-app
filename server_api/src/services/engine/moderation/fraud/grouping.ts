import { normalizeFingerprintValue } from "../../../../utils/fingerprint_data.js";
import type { Collection, FraudGroup, FraudItem, Selection } from "./types.js";

export const isText = (collection: Collection) =>
  collection === "posts" || collection === "points";

export function fingerprintStart(collection: Collection) {
  return new Date(2022, 1, collection === "endorsements" ? 16 : 24).getTime();
}

function groupKey(
  item: FraudItem,
  { collectionType, selectedMethod }: Selection,
  debug: boolean,
) {
  const { ip_address: ip, post_id, point_id, user_agent } = item;
  const fingerprint = normalizeFingerprintValue(item.data?.browserFingerprint);
  switch (selectedMethod) {
    case "byIpAddress":
      return ip;
    case "byIpUserAgentPostId":
      return `${ip}:${post_id}:${user_agent}`;
    case "byIpUserAgentPointId":
      return `${ip}:${point_id}:${user_agent}`;
    case "byIpFingerprintPostId":
      return fingerprint && `${ip}:${post_id}:${fingerprint}`;
    case "byIpFingerprintPointId":
      return fingerprint && `${ip}:${point_id}:${fingerprint}`;
    case "byIpFingerprint":
      return fingerprint && `${ip}:${fingerprint}`;
    case "byMissingBrowserFingerprint": {
      const id = normalizeFingerprintValue(item.data?.browserId);
      if (
        (fingerprint && id) ||
        (!debug &&
          +new Date(item.created_at) <= fingerprintStart(collectionType))
      )
        return;
      const text = isText(collectionType);
      if (!fingerprint && !id) {
        item.confidenceScore = text ? "50%" : "100%";
        return "bothUndefined";
      }
      if (!id) {
        item.confidenceScore = text ? "45%" : "90%";
        return "browserIdUndefined";
      }
      item.confidenceScore = text ? "60%" : "70%";
      return "fingerPrintUndefined";
    }
  }
}

export function groupItems(
  items: FraudItem[],
  selection: Selection,
  debug = false,
): FraudGroup[] {
  const byKey = new Map<string, FraudItem[]>();
  for (const item of items) {
    const key = groupKey(item, selection, debug);
    if (key === undefined) continue;
    const group = byKey.get(key);
    if (group) group.push(item);
    else byKey.set(key, [item]);
  }
  return Array.from(byKey, ([key, items]) => ({ key, items })).sort(
    (a, b) => b.items.length - a.items.length,
  );
}
