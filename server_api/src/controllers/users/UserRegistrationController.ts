import { setTimeout as delay } from "node:timers/promises";
import models from "../../models/index.cjs";
import type { User } from "../../models/instances.js";
import type { ApiHandler } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import { userResponse } from "./details.js";
import { registrationError, userError } from "./responses.js";

function setAnswers(
  user: Pick<User, "private_profile_data">,
  answers: unknown,
) {
  user.private_profile_data = {
    ...user.private_profile_data,
    registration_answers: answers,
  };
}

export class UserRegistrationController {
  static readonly answers: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const user = await models.User.findByPk(req.user.id, {
        attributes: ["id", "private_profile_data"],
        rejectOnEmpty: true,
      });
      setAnswers(user, req.body.registration_answers);
      await user.save();
      res.sendStatus(200);
    } catch (error) {
      userError(res, "setRegistrationAnswers", error);
    }
  };

  static readonly register: ApiHandler = async (req, res) => {
    try {
      const user = models.User.build({
        email: req.body.email.toLowerCase(),
        name: req.body.name,
        notifications_settings:
          models.AcNotification.defaultNotificationSettings,
        status: "active",
      });
      user.createPasswordHash(req.body.password);
      if (req.body.registration_answers)
        setAnswers(user, req.body.registration_answers);
      await user.save();
      try {
        await completed((done) => req.logIn(user, done));
      } catch (error) {
        return userError(res, "registerUser", error, 401);
      }
      await delay(50);
      res.send({
        ...userResponse(user),
        hasRegistrationAnswers: !!req.body.registration_answers,
      });
    } catch (error) {
      registrationError(res, error);
    }
  };

  static readonly anonymous: ApiHandler = async (req, res) => {
    try {
      const {
        groupId,
        oneTimeLoginName,
        trackingParameters,
        registration_answers,
      } = req.body;
      const group = await models.Group.findByPk(groupId, {
        attributes: ["id", "configuration"],
      });
      if (
        !group?.configuration?.allowAnonymousUsers &&
        !group?.configuration?.allowOneTimeLoginWithName
      )
        return res.sendStatus(401);
      if (!req.sessionID) return res.sendStatus(401);
      const email = req.sessionID + "_anonymous@citizens.is";
      let user = await models.User.findOne({ where: { email } });
      if (!user?.profile_data?.isAnonymousUser) {
        user = models.User.build({
          email,
          name: oneTimeLoginName || "Anonymous User",
          notifications_settings:
            models.AcNotification.anonymousNotificationSettings,
          status: "active",
          profile_data: { isAnonymousUser: true, trackingParameters },
        });
        if (registration_answers) setAnswers(user, registration_answers);
        await user.save();
      }
      const participant = user;
      await completed((done) => req.logIn(participant, done));
      await delay(100);
      res.send({
        ...userResponse(user),
        hasRegistrationAnswers:
          !!user.private_profile_data?.registration_answers,
      });
    } catch (error) {
      registrationError(res, error);
    }
  };
}
