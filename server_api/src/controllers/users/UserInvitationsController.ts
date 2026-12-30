import type { Transaction } from "sequelize";
import { requireUser, type ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { completed } from "../../utils/callback.js";
import { userError } from "./responses.js";

function findInvite(token: string, transaction?: Transaction) {
  return models.Invite.findOne({
    where: { token, joined_at: null },
    include: [
      {
        model: models.User,
        as: "FromUser",
        attributes: ["id", "name"],
        required: true,
      },
      { model: models.Group, required: false },
      { model: models.Community, required: false },
    ],
    transaction,
    lock: transaction && { level: transaction.LOCK.UPDATE, of: models.Invite },
  });
}

export class UserInvitationsController {
  static readonly info: ApiHandler = async (req, res) => {
    try {
      const invite = await findInvite(req.params.token);
      if (!invite) return res.sendStatus(404);
      const target = invite.Group ?? invite.Community;
      res.send({
        configuration: target?.configuration,
        targetName: target?.name,
        inviteName: invite.FromUser?.name,
        targetEmail: invite.metadata ? invite.metadata.toEmail : null,
      });
    } catch (error) {
      userError(res, "invite info", error);
    }
  };

  static readonly accept: ApiHandler = async (req, res) => {
    if (!requireUser(req, res)) return;
    const userId = req.user.id;
    try {
      const result = await models.sequelize.transaction(async (transaction) => {
        const invite = await findInvite(req.params.token, transaction);
        const target = invite?.Group ?? invite?.Community;
        if (!invite || !target) return null;
        if (invite.Group) {
          await completed((done) =>
            models.Group.addUserToGroupIfNeeded(
              target.id,
              req,
              done,
              transaction,
            ),
          );
        } else if (invite.Community) {
          // Match group joins and rating imports. A membership can have
          // been inserted while we waited for the community counter.
          const community = await models.Community.findByPk(
            invite.Community.id,
            {
              attributes: ["id"],
              lock: transaction.LOCK.NO_KEY_UPDATE,
              transaction,
            },
          );
          if (!community) return null;
          if (!(await community.hasCommunityUser(userId, { transaction }))) {
            await community.addCommunityUser(userId, { transaction });
            await community.increment("counter_users", { transaction });
          }
        }
        invite.joined_at = new Date();
        await invite.save({ transaction });
        return {
          name: target.name,
          redirectTo: (invite.Group ? "/group/" : "/community/") + target.id,
        };
      });
      if (!result) return res.sendStatus(404);
      res.send(result);
    } catch (error) {
      userError(res, "accept invite", error);
    }
  };
}
