import { fingerprintStart, groupItems, isText } from "./grouping.js";
import type { Collection, FraudItem, Method, Selection } from "./types.js";

// Strict lower bounds. Each row is ordered from the highest threshold down.
function band(value: number, lowerBounds: number[], scores: number[]) {
  return scores[lowerBounds.findIndex((bound) => value > bound)];
}

function volumeScore(ratio: number, collection: Collection, method: Method) {
  const text = isText(collection);
  const vote = collection === "endorsements";
  switch (method) {
    case "byIpAddress":
      return band(
        ratio,
        [100, 50, 25, 10, 5, 2, 1],
        text
          ? [70, 65, 40, 35, 20, 15, 10]
          : vote
            ? [90, 80, 70, 60, 50, 40, 30]
            : [90, 85, 80, 75, 70, 65, 50],
      );
    case "byIpFingerprint":
      return band(
        ratio,
        [5, 4, 3, 2, 1],
        text
          ? [70, 60, 40, 20, 10]
          : vote
            ? [90, 80, 60, 55, 30]
            : [99, 95, 90, 85, 80],
      );
    case "byIpFingerprintPointId":
    case "byIpFingerprintPostId":
      return band(
        ratio,
        [10, 5, 4, 3, 2, 1],
        text ? [60, 40, 35, 20, 15, 5] : [100, 98, 95, 90, 85, 80],
      );
    case "byIpUserAgentPointId":
    case "byIpUserAgentPostId":
      return band(
        ratio,
        [10, 5, 4, 3, 2, 1],
        text ? [70, 60, 50, 40, 30, 20] : [95, 90, 85, 80, 75, 70],
      );
  }
}

function timingScore(items: FraudItem[]) {
  const days = new Map<string, number[]>();
  for (const item of items) {
    const date = new Date(item.created_at);
    const day = date.toDateString();
    const times = days.get(day);
    if (times) times.push(+date);
    else days.set(day, [+date]);
  }
  let total = 0;
  for (const times of days.values()) {
    times.sort((a, b) => a - b);
    let seconds = 0;
    for (let i = 1; i < times.length; i++)
      seconds += Math.round((times[i] - times[i - 1]) / 1000);
    const mean = times.length === 1 ? Infinity : seconds / (times.length - 1);
    const index = [1, 5, 50, 100, 200, 400, 800, 900].findIndex(
      (limit) => mean < limit,
    );
    total += [99, 97, 95, 90, 85, 80, 75, 60][index] ?? 50;
  }
  return total / days.size;
}

export function scanGroups(
  items: FraudItem[],
  selection: Selection,
  dimensions = new Map<number, number>(),
  debug = false,
) {
  const { collectionType, selectedMethod } = selection;
  const groups = groupItems(items, selection, debug);
  if (debug) {
    for (const group of groups)
      for (const item of group.items) item.confidenceScore ??= "0%";
    return groups;
  }
  if (selectedMethod === "byMissingBrowserFingerprint") return groups;
  const acrossParents =
    selectedMethod === "byIpAddress" || selectedMethod === "byIpFingerprint";
  const parents = new Set<number>();
  if (acrossParents && collectionType !== "posts") {
    for (const group of groups)
      for (const item of group.items) {
        const id =
          collectionType === "pointQualities" ? item.point_id : item.post_id;
        if (id != null) parents.add(id);
      }
  }
  const multiplier = isText(collectionType) ? 10 : 1;
  const denominator = Math.max(1, parents.size) * multiplier;
  const start = fingerprintStart(collectionType);
  return groups.filter((group) => {
    const count =
      collectionType === "ratings"
        ? group.items.reduce(
            (sum, item) =>
              sum + 1 / (dimensions.get(item.Post?.Group?.id ?? 0) ?? 1),
            0,
          )
        : group.items.length;
    const score = volumeScore(
      count / denominator,
      collectionType,
      selectedMethod,
    );
    if (score === undefined) return false;
    const weighted = ((score + timingScore(group.items)) / 2).toFixed(0) + "%";
    for (const item of group.items) {
      const empty =
        item.data &&
        !Object.keys(item.data).length &&
        +new Date(item.created_at) > start;
      item.confidenceScore = empty
        ? isText(collectionType)
          ? "50%"
          : "100%"
        : weighted;
    }
    return true;
  });
}
