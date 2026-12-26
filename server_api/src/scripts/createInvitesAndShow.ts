import { randomBytes } from "node:crypto";
import type { Database } from "../models/types.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";

export async function createInvitesAndShow(
  db: Database,
  [target, sender, total, campaignName]: Args,
) {
  const community_id = positiveInt(target, "community ID");
  const from_user_id = positiveInt(sender, "sender ID");
  const count = positiveInt(total, "invite count");
  return db.sequelize.transaction(async (transaction) => {
    const community = await db.Community.findByPk(community_id, {
      attributes: ["id", "hostname"],
      include: [
        { model: db.Domain, attributes: ["id", "domain_name"], required: true },
      ],
      transaction,
    });
    if (!community?.Domain?.domain_name || !community.hostname)
      throw new CommandError("Missing community or domain");
    if (
      !(await db.User.findByPk(from_user_id, {
        attributes: ["id"],
        transaction,
      }))
    )
      throw new CommandError("Sender not found");
    const prefix = `https://${community.hostname}.${community.Domain.domain_name}/user/accept/invite/`;
    const expires_at = new Date(Date.now() + 30 * 86400000);
    const urls: string[] = [];
    for (let i = 0; i < count; i++) {
      const token = randomBytes(20).toString("hex");
      await db.Invite.create(
        {
          token,
          expires_at,
          type: db.Invite.INVITE_TO_COMMUNITY,
          community_id,
          from_user_id,
          metadata: { toEmail: null, campaignName },
        },
        { transaction },
      );
      urls.push(prefix + token);
    }
    return urls;
  });
}

if (import.meta.main)
  await runCommand(async (db, args) => {
    // Only print the URLs after the transaction commits. Do not log tokens.
    for (const url of await createInvitesAndShow(db, args)) console.log(url);
  });
