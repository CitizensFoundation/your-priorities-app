import { completed } from "../../utils/callback.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import crypto from "node:crypto";
import { type ApiHandler } from "../../httpTypes.js";

export class GroupInvitationsController {
  static readonly inviteAnonymousUsers: ApiHandler = async function (req, res) {
    try {
      const group = await models.Group.findOne({
        where: { id: req.params.groupId },
        attributes: ["id", "community_id"],
      });

      if (!group) return res.sendStatus(404);
      if (!req.user) return res.sendStatus(401);
      const emails: unknown = req.body.emails;

      if (typeof emails !== "string" || !emails) {
        res.sendStatus(400);
        log.error("No emails provided", {
          emails,
        });
        return;
      }

      const emailArray = emails.split("\n").map((email) => email.trim());

      // Validate each email
      const validEmails = emailArray.filter((email) => {
        // Basic email validation regex
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        return emailRegex.test(email);
      });

      if (validEmails.length !== emailArray.length) {
        log.error("Invalid email addresses", {
          invalidEmails: emailArray.filter(
            (email) => !validEmails.includes(email),
          ),
        });
      }

      const { AgentInviteManager } =
        await import("../../agents/managers/emailInvitesManager.js");

      for (const email of validEmails) {
        const token = crypto.randomBytes(20).toString("hex");

        const invite = await models.Invite.create({
          token,
          expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year expiry
          type: models.Invite.INVITE_TO_COMMUNITY_AND_GROUP_AS_ANON,
          community_id: group.community_id,
          from_user_id: req.user.id,
        });

        const invite_link = `https://app.${req.ypDomain.domain_name}/group/${group.id}?anonInvite=1&token=${token}&forAgentBundle=1`;

        await AgentInviteManager.sendInviteEmail(
          invite_link,
          req.body.agentRunId,
          group.id,
          req.user,
          email,
        );

        log.info("Invite Created", {
          email,
          inviteId: invite.id,
        });
      }

      res.sendStatus(200);
    } catch (error) {
      log.error("Error inviting user emails as anons", {
        error,
      });
      res.sendStatus(500);
    }
  };

  static readonly inviteUser: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const sender = req.user;
    const id = Number(req.params.groupId);
    const email = req.params.userEmail;
    try {
      const user = await models.User.findOne({
        where: { email },
        attributes: ["id", "email"],
      });
      if (req.query.addToGroupDirectly) {
        if (!user) return res.sendStatus(404);
        const group = await models.Group.findByPk(id, {
          attributes: ["id"],
          rejectOnEmpty: true,
        });
        await group.addGroupUser(user.id);
      } else {
        const token = crypto.randomBytes(20).toString("hex");
        const invite = await models.Invite.create({
          token,
          expires_at: new Date(Date.now() + 3600000 * 24 * 30 * 365 * 1000),
          type: models.Invite.INVITE_TO_GROUP,
          group_id: id,
          from_user_id: sender.id,
          metadata: { toEmail: email },
        });
        const group = await models.Group.findByPk(id, {
          attributes: ["id", "community_id"],
          include: [
            { model: models.Community, attributes: ["id", "domain_id"] },
          ],
        });
        await completed((done) =>
          models.AcActivity.inviteCreated(
            {
              email,
              user_id: user?.id ?? null,
              sender_user_id: sender.id,
              sender_name: sender.name,
              group_id: id,
              domain_id: group?.Community?.domain_id ?? req.ypDomain.id,
              invite_id: invite.id,
              token,
            },
            done,
          ),
        );
      }
      res.sendStatus(200);
    } catch (error) {
      log.error("Group invitation failed", { error, groupId: id });
      res.sendStatus(500);
    }
  };
}
