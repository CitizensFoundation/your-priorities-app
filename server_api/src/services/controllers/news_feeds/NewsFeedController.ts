import { action } from "../../../controllers/shared/action.js";
import {
  feedDateOptions,
  type ScopeKey,
} from "../../engine/news_feeds/news_feeds_utils.js";
import { getCuratedNewsItems } from "../../engine/news_feeds/generate_dynamically.js";

function curated(key: ScopeKey) {
  return action("News feed", key, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.sendStatus(400);
    if (!req.user) return res.sendStatus(401);
    res.send(
      await getCuratedNewsItems({
        ...feedDateOptions(req.query),
        [key]: id,
        user_id: req.user.id,
      }),
    );
  });
}

export class NewsFeedController {
  static readonly domain = curated("domain_id");
  static readonly community = curated("community_id");
  static readonly group = curated("group_id");
  static readonly post = curated("post_id");
}
