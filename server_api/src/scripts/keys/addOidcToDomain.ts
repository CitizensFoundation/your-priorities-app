import type { Database } from "../../models/types.js";
import {
  type Args,
  argument,
  CommandError,
  positiveInt,
  runCommand,
} from "../command.js";

export async function addOidcToDomain(db: Database, args: Args) {
  const [
    domain,
    client,
    secret,
    issuer,
    authorizationURL,
    tokenURL,
    userInfoURL,
    endSessionURL,
  ] = args;
  const id = positiveInt(domain, "domain ID");
  const oidc = {
    client_id: argument(client, "client ID"),
    client_secret: argument(
      secret === "-" ? process.env.YP_OIDC_CLIENT_SECRET : secret,
      "client secret",
    ),
    issuer: argument(issuer, "issuer"),
    authorizationURL: argument(authorizationURL, "authorization URL"),
    tokenURL: argument(tokenURL, "token URL"),
    userInfoURL: argument(userInfoURL, "user info URL"),
    endSessionURL,
  };
  await db.sequelize.transaction(async (transaction) => {
    const target = await db.Domain.findByPk(id, {
      attributes: ["id", "secret_api_keys"],
      transaction,
      lock: true,
    });
    if (!target) throw new CommandError("Domain not found");
    await target.update(
      { secret_api_keys: { ...target.secret_api_keys, oidc } },
      { transaction, logging: false },
    );
  });
}
if (import.meta.main) await runCommand(addOidcToDomain);
