import colorHash from "color-hash";
import moment from "moment";
import type { Collection, FraudGroup } from "./types.js";
import { normalizeFingerprintValue } from "../../../../utils/fingerprint_data.js";

// color-hash v2's CommonJS build wraps the constructor in a default property.
const ColorHash =
  typeof colorHash === "function"
    ? colorHash
    : (colorHash as { default: typeof colorHash }).default;

function dictionary() {
  const values: string[] = [];
  const byValue = new Map<string, number>();
  function index(input?: string | null) {
    const value = input ?? "";
    let position = byValue.get(value);
    if (position === undefined) {
      position = values.push(value) - 1;
      byValue.set(value, position);
    }
    return position;
  }
  return { values, index };
}

export function compress(
  groups: FraudGroup[],
  collection: Collection,
): YpCompressedFraudManagementData {
  const colors = dictionary(),
    addresses = dictionary(),
    agents = dictionary();
  const names = dictionary(),
    emails = dictionary(),
    posts = dictionary();
  const hash = new ColorHash({ lightness: 0.83 });
  const items: YpFraudManagementItem[] = [];
  for (const [key, group] of groups.entries()) {
    const backgroundColor = colors.index(hash.hex(group.key));
    for (const item of group.items) {
      const created = moment(item.created_at);
      const confidenceScore = item.confidenceScore ?? "0%";
      const compressed: YpFraudManagementItem = {
        id: item.id,
        key,
        backgroundColor,
        groupCount: group.items.length,
        confidenceScore,
        confidenceScoreSort: parseInt(confidenceScore, 10),
        created_at: created.format("DD/MM/YY HH:mm:ss"),
        createAtValue: created.valueOf(),
        ip_address: addresses.index(item.ip_address),
        user_agent: agents.index(item.user_agent),
        value: item.value,
        point_id: item.point_id ?? undefined,
        post_id: item.post_id ?? undefined,
        User: {
          id: item.User?.id,
          email: emails.index(item.User?.email),
          name: names.index(item.User?.name),
        },
        data: {
          browserId: normalizeFingerprintValue(item.data?.browserId),
          browserFingerprint: normalizeFingerprintValue(
            item.data?.browserFingerprint,
          ),
        },
      };
      if (collection === "posts") compressed.name = posts.index(item.name);
      else if (collection === "pointQualities") {
        const post = item.Point?.Post;
        compressed.Point = {
          id: item.Point?.id,
          Post: { id: post?.id, name: posts.index(post?.name) },
        };
      } else
        compressed.Post = {
          id: item.Post?.id,
          name: posts.index(item.Post?.name),
        };
      items.push(compressed);
    }
  }
  return {
    items,
    cBackgroundColors: colors.values,
    cIpAddresses: addresses.values,
    cUserAgents: agents.values,
    cEmails: emails.values,
    cNames: names.values,
    cPostNames: posts.values,
  };
}
