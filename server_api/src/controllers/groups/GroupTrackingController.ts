import models from "../../models/index.cjs";
import request from "../../utils/requestCompat.js";
import { completed } from "../../utils/callback.js";
import { action } from "../shared/action.js";

function track(key: "openCount" | "completeCount") {
  return action("Group", key, async (req, res) => {
    const params = req.body?.originalQueryParameters;
    if (params?.yu) {
      await completed((done) =>
        models.AcCampaign.updateCampaignAndUser(params, key, done),
      );
    } else if (key === "completeCount") {
      const group = await models.Group.findByPk(req.params.id, {
        attributes: ["id", "configuration"],
      });
      const url = group?.configuration?.externalGoalTriggerUrl;
      if (!url) return res.sendStatus(404);
      await completed((done) =>
        request.get({ url, qs: req.body }, (error, response) => {
          if (error) return done(error);
          if (response?.statusCode !== 200)
            return done(new Error("Goal request failed"));
          done();
        }),
      );
    }
    res.sendStatus(200);
  });
}

export class GroupTrackingController {
  static readonly trackOpen = track("openCount");
  static readonly trackGoal = track("completeCount");
}
