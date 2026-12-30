import { requireUser, type ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import { completed } from "../../utils/callback.js";
import { linkAccounts } from "./linkAccounts.js";
import { userError } from "./responses.js";

function disconnect(field: "facebook_id" | "ssn"): ApiHandler {
  return async (req, res) => {
    if (!requireUser(req, res)) return;
    try {
      const user = await models.User.findByPk(req.user.id);
      if (!user) return res.sendStatus(404);
      user[field] = null;
      await user.save();
      res.sendStatus(200);
    } catch (error) {
      userError(res, "disconnect", error);
    }
  };
}

export class UserAccountsController {
  static readonly setEmail: ApiHandler = async (req, res) => {
    if (!requireUser(req, res)) return;
    try {
      const { email } = req.body;
      if (await models.User.findOne({ where: { email }, attributes: ["id"] }))
        return res.send({ alreadyRegistered: true });
      const user = await models.User.findByPk(req.user.id);
      if (!user) return res.sendStatus(404);
      await user.update({ email });
      res.send({ email: user.email });
    } catch (error) {
      userError(res, "set email", error);
    }
  };

  static readonly confirmationShown: ApiHandler = async (req, res) => {
    if (!requireUser(req, res)) return;
    try {
      const user = await models.User.findByPk(req.user.id, {
        attributes: ["id", "profile_data"],
      });
      if (!user) return res.sendStatus(404);
      if (user.profile_data?.saml_show_confirm_email_completed === false)
        await user.update({
          profile_data: {
            ...user.profile_data,
            saml_show_confirm_email_completed: true,
          },
        });
      res.sendStatus(200);
    } catch (error) {
      userError(res, "confirm email", error);
    }
  };

  static readonly disconnectFacebook = disconnect("facebook_id");
  static readonly disconnectSaml = disconnect("ssn");

  static readonly link: ApiHandler = async (req, res) => {
    if (!requireUser(req, res)) return;
    try {
      const result = await linkAccounts(
        req.user,
        req.body.email,
        req.body.password,
      );
      if (!result) return res.sendStatus(404);
      if (!result.user) return res.send({ error: result.error });
      const { user } = result;
      queue.add(
        "process-deletion",
        {
          type: "move-user-endorsements",
          toUserId: user.id,
          fromUserId: req.user.id,
        },
        "high",
      );
      try {
        await completed((done) => req.logIn(user, done));
      } catch (error) {
        return userError(res, "link accounts", error, 401);
      }
      res.send({ email: user.email, accountLinked: true });
    } catch {
      res.send({ error: "Unexpected error" });
    }
  };
}
