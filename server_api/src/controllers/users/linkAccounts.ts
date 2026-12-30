import _ from "lodash";
import { Op, type Transaction } from "sequelize";
import models from "../../models/index.cjs";
import type { User } from "../../models/instances.js";

function verifyPassword(
  user: User,
  password: string,
  transaction: Transaction,
) {
  return new Promise<boolean>((resolve, reject) =>
    user.validatePassword(
      password,
      (error, verified) => (error ? reject(error) : resolve(!!verified)),
      transaction,
    ),
  );
}

function moveIdentity(source: User, target: User, provider?: string) {
  switch (provider) {
    case "facebook":
    case "google":
    case "twitter":
    case "github": {
      const key = `${provider}_id` as const;
      if (!source[key]) return false;
      target[key] = source[key];
      source[key] = null;
      if (provider === "facebook") target.provider = "facebook";
      break;
    }
    case "saml":
    case "oidc": {
      if (!source.ssn) return false;
      target.ssn = source.ssn;
      target.UserSSN = source.ssn;
      target.provider = "saml";
      source.ssn = null;
      if (source.profile_data)
        target.profile_data = _.merge(
          {},
          source.profile_data,
          target.profile_data,
        );
      if (source.private_profile_data)
        target.private_profile_data = _.merge(
          {},
          source.private_profile_data,
          target.private_profile_data,
        );
      break;
    }
    default:
      return false;
  }
  target.loginProvider = provider;
  return true;
}

export async function linkAccounts(
  session: Express.User,
  email: string,
  password: string,
) {
  return models.sequelize.transaction(async (transaction) => {
    const users = await models.User.findAll({
      where: { [Op.or]: [{ id: session.id }, { email }] },
      order: [["id", "asc"]],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const source = users.find((user) => user.id === session.id);
    const target = users.find((user) => user.email === email);
    if (!source || !target) return null;
    if (!(await verifyPassword(target, password, transaction)))
      return { error: "wrong password" };
    if (
      source.id === target.id ||
      !moveIdentity(source, target, session.loginProvider)
    )
      return { error: "no login provider to move from" };
    await source.save({ transaction });
    await target.save({ transaction });
    return { user: target };
  });
}
