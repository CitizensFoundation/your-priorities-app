import { Op } from "sequelize";
import type { RequestHandler } from "express";
import models from "../models/index.cjs";
import { completed } from "../utils/callback.js";
import log from "../utils/loggerTs.js";

export function acceptAnonymousInvite(
  token: string,
  sessionId: string,
  userId?: number,
) {
  return models.sequelize.transaction(async (transaction) => {
    const invite = await models.Invite.findOne({
      where: {
        token,
        joined_at: null,
        type: models.Invite.INVITE_TO_COMMUNITY_AND_GROUP_AS_ANON,
        [Op.or]: [
          { expires_at: null },
          { expires_at: { [Op.gt]: new Date() } },
        ],
      },
      transaction,
      lock: true,
    });
    if (!invite) return null;
    const community = invite.community_id
      ? await models.Community.findByPk(invite.community_id, { transaction })
      : null;
    const group = invite.group_id
      ? await models.Group.findByPk(invite.group_id, { transaction })
      : null;
    if (
      (invite.community_id && !community) ||
      (invite.group_id && !group) ||
      (!community && !group)
    )
      return null;
    if (community && group && group.community_id !== community.id) return null;

    const email = sessionId + "_v3anonymous@citizens.is";
    const user = userId
      ? await models.User.findByPk(userId, { transaction })
      : ((await models.User.findOne({ where: { email }, transaction })) ??
        (await models.User.create(
          {
            email,
            name: "Invited User",
            status: "active",
            notifications_settings:
              models.AcNotification.anonymousNotificationSettings,
          },
          { transaction },
        )));
    if (!user) return null;
    if (community) await community.addCommunityUser(user.id, { transaction });
    if (group) await group.addGroupUser(user.id, { transaction });
    await invite.update({ joined_at: new Date() }, { transaction });
    return user;
  });
}

export const anonymousInvitation: RequestHandler = async (req, _res, next) => {
  const { anonInvite, token } = req.query;
  if (anonInvite && typeof token === "string" && token && req.sessionID) {
    try {
      const user = await acceptAnonymousInvite(
        token,
        req.sessionID,
        req.user?.id,
      );
      if (user) await completed((done) => req.logIn(user, done));
    } catch (error) {
      log.error("Anonymous invitation failed", { error });
    }
  }
  next();
};
