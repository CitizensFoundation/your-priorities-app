import log from "../../utils/loggerTs.js";
import type { ApiHandler } from "../../httpTypes.js";
import { getMapForCommunity } from "../../utils/community_mapping_tools.js";
export class CommunityAnalyticsController {
  static readonly recursiveMap: ApiHandler = async (req, res) => {
    try {
      const map = await getMapForCommunity(req.params.id, {
        targetLocale: req.query.useEnglish ? "en" : undefined,
      });
      res.send(map);
    } catch (error) {
      log.error("Error in getting recursiveMap", { error });
      res.sendStatus(500);
    }
  };
}
