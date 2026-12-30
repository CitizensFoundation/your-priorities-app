import { randomBytes } from "node:crypto";
import { Op, type Transaction } from "sequelize";
import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { completed } from "../../utils/callback.js";
import { getSessionUser } from "./details.js";
import { userError } from "./responses.js";

const resetLifetime = 10 * 24 * 60 * 60 * 1000;

function findReset(token: string, transaction?: Transaction) {
  return models.User.findOne({
    where: {
      reset_password_token: token,
      reset_password_expires: { [Op.gt]: new Date() },
    },
    attributes: [
      "id",
      "email",
      "reset_password_token",
      "reset_password_expires",
      "legacy_passwords_disabled",
    ],
    transaction,
    lock: transaction?.LOCK.UPDATE,
  });
}

export class UserPasswordsController {
  static readonly forgot: ApiHandler = async (req, res) => {
    try {
      const user = await models.User.findOne({
        where: { email: req.body.email.toLowerCase() },
        attributes: ["id", "email"],
      });
      if (!user) return res.sendStatus(404);
      const token = randomBytes(20).toString("hex");
      await user.update({
        reset_password_token: token,
        reset_password_expires: new Date(Date.now() + resetLifetime),
      });
      await completed((done) =>
        models.AcActivity.createPasswordRecovery(
          { id: user.id, email: user.email },
          req.ypDomain,
          req.ypCommunity,
          token,
          done,
        ),
      );
      res.sendStatus(200);
    } catch (error) {
      userError(res, "forgot password", error);
    }
  };

  static readonly checkReset: ApiHandler = async (req, res) => {
    try {
      const user = await findReset(req.params.token);
      res.send(user ? await getSessionUser(user.id) : { error: "not_found" });
    } catch (error) {
      userError(res, "check reset", error);
    }
  };

  static readonly reset: ApiHandler = async (req, res) => {
    try {
      // Hold the row until the token is cleared so two simultaneous requests
      // cannot both use it.
      const user = await models.sequelize.transaction(async (transaction) => {
        const found = await findReset(req.params.token, transaction);
        if (!found) return null;
        found.createPasswordHash(req.body.password);
        found.reset_password_token = null;
        found.reset_password_expires = null;
        found.legacy_passwords_disabled = true;
        return found.save({ transaction });
      });
      if (!user) return res.send({ error: "not_found" });
      await completed((done) => req.logIn(user, done));
      await completed((done) =>
        models.AcActivity.createActivity(
          {
            type: "activity.password.changed",
            userId: user.id,
            domainId: req.ypDomain.id,
          },
          done,
        ),
      );
      res.send(await getSessionUser(user.id));
    } catch (error) {
      userError(res, "reset password", error);
    }
  };
}
