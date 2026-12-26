import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import plausiblemanagerModule from "../../services/engine/analytics/plausible/manager.cjs";
const { plausibleStatsProxy } = plausiblemanagerModule;

export class PostAnalyticsController {
  static readonly proxy: ApiHandler = async (req, res) => {
    try {
      const plausibleData = await plausibleStatsProxy(req.body.plausibleUrl, {
        postId: req.params.postId,
      });
      res.send(plausibleData);
    } catch (error) {
      log.error("Could not get plausibleStatsProxy", {
        err: error,
        context: "getPlausibleSeries",
        user: toJson(userSummary(req.user)),
      });
      res.sendStatus(500);
    }
  };
}
