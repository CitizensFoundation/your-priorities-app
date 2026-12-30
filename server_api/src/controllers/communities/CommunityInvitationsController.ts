import { completed } from "../../utils/callback.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import crypto from "node:crypto";
import { type ApiHandler } from "../../httpTypes.js";

export class CommunityInvitationsController {
  static readonly invite: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const sender = req.user;
    const id = Number(req.params.communityId);
    const email = req.params.userEmail;
    try {
      const user = await models.User.findOne({
        where: { email },
        attributes: ["id", "email"],
      });
      if (req.query.addToCommunityDirectly) {
        if (!user) return res.sendStatus(404);
        const community = await models.Community.findByPk(id, {
          attributes: ["id"],
          rejectOnEmpty: true,
        });
        await community.addCommunityUser(user.id);
      } else {
        const token = crypto.randomBytes(20).toString("hex");
        const invite = await models.Invite.create({
          token,
          expires_at: new Date(Date.now() + 3600000 * 24 * 30 * 365 * 1000),
          type: models.Invite.INVITE_TO_COMMUNITY,
          community_id: id,
          from_user_id: sender.id,
          metadata: { toEmail: email },
        });
        const community = await models.Community.findByPk(id, {
          attributes: ["id", "domain_id"],
        });
        await completed((done) =>
          models.AcActivity.inviteCreated(
            {
              email,
              user_id: user?.id ?? null,
              sender_user_id: sender.id,
              sender_name: sender.name,
              community_id: id,
              domain_id: community?.domain_id ?? req.ypDomain.id,
              invite_id: invite.id,
              token,
            },
            done,
          ),
        );
      }
      res.sendStatus(200);
    } catch (error) {
      log.error("Community invitation failed", { error, communityId: id });
      res.sendStatus(500);
    }
  };
}
