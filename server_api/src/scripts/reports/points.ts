import type { Point } from "../../models/instances.js";

export function argumentsForPost(post: {
  Points?: (Pick<Point, "value" | "content"> & {
    PointRevisions?: { content: string }[];
  })[];
}) {
  const positive: string[] = [],
    negative: string[] = [];
  for (const point of post.Points ?? []) {
    const content = point.PointRevisions?.at(-1)?.content ?? point.content;
    if (point.value > 0) positive.push(content);
    if (point.value < 0) negative.push(content);
  }
  return [positive.join("\n\n"), negative.join("\n\n")] as const;
}
