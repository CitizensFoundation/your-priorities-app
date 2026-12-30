import models from "../../models/index.cjs";
import { discussionMove } from "../shared/discussionMoves.js";
import type { ApiHandler } from "../../httpTypes.js";
import { copyGroup } from "../../utils/copy_utils.js";
import { sendGroupOrError } from "./responses.js";

export class GroupCopyController {
  private static duplicate(toCommunity: boolean): ApiHandler {
    return async (req, res) => {
      try {
        const group = await models.Group.findByPk(req.params.id, {
          attributes: ["id", "community_id"],
        });
        if (!group) return res.sendStatus(404);
        const targetId = toCommunity
          ? req.params.communityId
          : group.community_id;
        const community = await models.Community.findByPk(
          targetId ?? undefined,
          {
            attributes: ["id", "domain_id"],
            include: [{ model: models.Domain, attributes: ["id"] }],
          },
        );
        if (!community || !community.domain_id) return res.sendStatus(404);
        if (
          toCommunity &&
          (!req.user || !(await community.hasCommunityAdmin(req.user.id)))
        )
          return res.sendStatus(401);
        const copy = await copyGroup(group.id, community, community.domain_id, {
          skipUsers: true,
          skipActivities: true,
        });
        res.send({ id: copy.id });
      } catch (error) {
        sendGroupOrError(res, null, "clone", req.user, error);
      }
    };
  }

  static readonly clone = GroupCopyController.duplicate(false);
  static readonly cloneToCommunity = GroupCopyController.duplicate(true);

  static readonly merge = discussionMove("Group");
}
