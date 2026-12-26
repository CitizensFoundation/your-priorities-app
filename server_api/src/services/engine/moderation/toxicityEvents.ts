import type { Post, Point } from "../../../models/instances.js";
import type { Scores } from "./perspective_api_client.js";
import queue from "../../workers/queue.cjs";

const string = (v: unknown) => (typeof v === "string" ? v : undefined);
export function severity(score: number) {
  return score > 0.75 ? "high" : score > 0.5 ? "medium" : "low";
}

export function toxicityEvent(model: Post | Point, scores: Scores) {
  const group = model.Group;
  const community = group?.Community;
  const domain = community?.Domain;
  const data = model.data;
  if (!group || !community || !domain || !data || scores.toxicityScore == null)
    return;
  const high = severity(scores.toxicityScore);
  const point = "post_status_change_id" in model;
  queue.add(
    "delayed-job",
    {
      type: "create-activity-from-app",
      workData: {
        postId: point ? model.post_id : model.id,
        pointId: point ? model.id : undefined,
        groupId: group.id,
        communityId: community.id,
        domainId: domain.id,
        userId: model.user_id,
        body: {
          type: `evaluated - ${point ? "point" : "post"} toxicity ${high}`,
          useTypeNameUnchanged: true,
          originalQueryString: string(data.originalQueryString),
          userLocale: string(data.userLocale),
          userAutoTranslate:
            typeof data.userAutoTranslate === "boolean"
              ? data.userAutoTranslate
              : string(data.userAutoTranslate),
          referrer: string(data.referrer) ?? "",
          url: string(data.url) ?? "",
          screen_width:
            typeof data.screen_width === "number"
              ? data.screen_width
              : (string(data.screen_width) ?? "1200"),
          props: scores,
          user_agent: model.user_agent || "Internal systems",
          ipAddress: model.ip_address || "127.0.0.1",
          server_timestamp: Date.now(),
        },
      },
    },
    "medium",
  );
}
