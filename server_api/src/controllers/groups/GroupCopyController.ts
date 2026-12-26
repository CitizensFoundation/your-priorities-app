import models from "../../models/index.cjs";
import { groupAdminForCreate } from "../../authorization/access.js";
import type { ApiHandler } from "../../httpTypes.js";
import type { Group } from "../../models/instances.js";
import copyUtils from "../../utils/copy_utils.cjs";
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
        const domainId = community.domain_id;
        const copy = await new Promise<Group>((resolve, reject) => {
          copyUtils.copyGroup(
            group.id,
            community,
            domainId,
            { skipUsers: true, skipActivities: true },
            (error: unknown, result?: Group | null) => {
              if (error || !result)
                reject(error ?? new Error("Missing group copy"));
              else resolve(result);
            },
          );
        });
        res.send({ id: copy.id });
      } catch (error) {
        sendGroupOrError(res, null, "clone", req.user, error);
      }
    };
  }

  static readonly clone = GroupCopyController.duplicate(false);
  static readonly cloneToCommunity = GroupCopyController.duplicate(true);

  static readonly merge: ApiHandler = async (req, res) => {
    const { id, groupId } = req.params;
    try {
      // Check both groups before moving any content. Keep the original route
      // middleware in place until its separate post permission is reviewed.
      if (
        !(await groupAdminForCreate({ id }, req)) ||
        !(await groupAdminForCreate({ id: groupId }, req))
      )
        return res.sendStatus(401);
      const destination = await models.Group.findByPk(groupId, {
        attributes: ["id"],
        include: [
          {
            model: models.Community,
            required: true,
            attributes: ["id"],
            include: [
              { model: models.Domain, required: true, attributes: ["id"] },
            ],
          },
        ],
      });
      if (!destination?.Community?.Domain) return res.sendStatus(404);
      const target = {
        group_id: destination.id,
        community_id: destination.Community.id,
        domain_id: destination.Community.Domain.id,
      };
      await models.sequelize.transaction(async (transaction) => {
        const posts = await models.Post.findAll({
          where: { group_id: id },
          transaction,
        });
        for (const post of posts) {
          await post.update({ group_id: target.group_id }, { transaction });
          await models.AcActivity.update(target, {
            where: { post_id: post.id },
            transaction,
          });
        }
      });
      res.sendStatus(200);
    } catch (error) {
      sendGroupOrError(res, null, "merge", req.user, error);
    }
  };
}
