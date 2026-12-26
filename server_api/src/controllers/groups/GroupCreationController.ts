import { completed } from "../../utils/callback.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import { type ApiHandler } from "../../httpTypes.js";
import { v4 as uuidv4 } from "uuid";
import { createGroup } from "./creation.js";

export class GroupCreationController {
  static readonly createWithCommunity: ApiHandler = async function (req, res) {
    log.info("Creating Community for Group", {
      context: "create",
      user: toJson(req.user),
    });
    if (!req.user) return res.sendStatus(401);
    const userId = req.user.id;
    const community = models.Community.build({
      name: "Community for Group: " + req.body.name,
      description: "Community for Group",
      access: 0,
      status: "hidden",
      domain_id: Number(req.params.domainId),
      user_id: req.user.id,
      configuration: {
        theme: {
          oneColorScheme: "tonal",
          variant: "monochrome",
        },
        onlyAdminsCanCreateGroups: true,
      },
      hostname: req.body.hostname || `${uuidv4()}.${req.ypDomain.domain_name}`,
      user_agent: req.useragent?.source,
      ip_address: req.clientIp,
    });

    try {
      await community.save();
      req.params.communityId = String(community.id);
      await completed((done) =>
        community.updateAllExternalCounters(
          req,
          "up",
          "counter_communities",
          done,
        ),
      );
      await community.addCommunityAdmin(userId);
      return createGroup(req, res);
    } catch (error) {
      log.error("Could not create community for group", { error });
      res.sendStatus(500);
    }
  };
  static readonly create: ApiHandler = createGroup;
}
