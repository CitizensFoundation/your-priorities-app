import { action } from "../../../controllers/shared/action.js";
import {
  dateOptions,
  type ScopeKey,
} from "../../engine/news_feeds/news_feeds_utils.js";
import {
  activitiesPage,
  enrichActivities,
} from "../../engine/news_feeds/activities.js";

function timeline(key: ScopeKey) {
  return action("Activities", key, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.sendStatus(400);
    const options = { ...dateOptions(req.query), [key]: id };
    const activities = await activitiesPage(
      options,
      key === "domain_id" || key === "community_id",
    );
    await enrichActivities(activities);
    res.send({
      activities,
      oldestProcessedActivityAt: activities.at(-1)?.created_at ?? null,
    });
  });
}
export class ActivityController {
  static readonly domain = timeline("domain_id");
  static readonly community = timeline("community_id");
  static readonly group = timeline("group_id");
  static readonly post = timeline("post_id");
}
