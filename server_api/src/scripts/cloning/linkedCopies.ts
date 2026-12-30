import type { Database } from "../../models/types.js";
import type { CopyOptions } from "../../utils/copy/context.js";
import { translationKey } from "../../services/models/translation/keys.js";
import { argument, CommandError, positiveInt } from "../command.js";
import { inputRows, linkTo } from "../csvInput.js";

interface Options {
  domain: string;
  admin: string;
  source: string;
  base?: string;
  language: "ru" | "sr";
  mode: "full" | "posts" | "linked";
}

export async function linkedCopies(
  db: Database,
  { domain, admin, source, base, language, mode }: Options,
) {
  const domainId = positiveInt(domain, "target domain ID");
  const user_id = positiveInt(admin, "link administrator ID");
  // The Serbian spreadsheets exist with and without a trailing, unused column.
  const rows = await inputRows(source, language === "sr" ? [4, 5] : 5);
  const { duplicateCommunity } =
    await import("../../utils/copy/communities.js");
  const { structure } = await import("../../utils/copy_utils.js");
  const { storeTranslation } =
    await import("../../services/utils/translation_helpers.js");
  const options: CopyOptions =
    mode === "full"
      ? { copyGroups: true, copyPosts: true, copyPoints: true }
      : { ...structure, copyPosts: true, deepCopyLinks: mode === "linked" };
  return db.sequelize.transaction(async (transaction) => {
    if (
      !(await db.Domain.findByPk(domainId, { attributes: ["id"], transaction }))
    )
      throw new CommandError("Destination domain not found");
    if (!(await db.User.findByPk(user_id, { attributes: ["id"], transaction })))
      throw new CommandError("Link administrator not found");
    const links = [];
    for (const [from, to, first, second, kyrgyz] of rows) {
      const name = argument(
        language === "sr" ? first : second,
        "community name",
      );
      const english = language === "sr" ? second : first;
      const parent = await db.Community.findOne({
        attributes: ["id", "name"],
        where: {
          id: positiveInt(to, "link community ID"),
          domain_id: domainId,
        },
        transaction,
        lock: true,
      });
      if (!parent)
        throw new CommandError("Link community outside destination domain");
      const copy = await duplicateCommunity(
        { domainId, transaction, options, communities: new Map() },
        positiveInt(from, "source community ID"),
        parent,
      );
      await copy.update(
        { hostname: copy.hostname + "-" + copy.id, name, language },
        { transaction },
      );
      for (const [locale, text] of [
        ["en", english],
        ["ky", language === "ru" ? kyrgyz : ""],
      ]) {
        if (text)
          await storeTranslation(
            translationKey("communityName", copy.id, locale, name),
            text,
            transaction,
          );
      }
      const label = "Link for community - " + parent.id;
      const group = await db.Group.create(
        {
          name: label,
          objectives: label,
          access: db.Group.ACCESS_PUBLIC,
          user_id,
          community_id: parent.id,
          configuration: { actAsLinkToCommunityId: copy.id },
        },
        { transaction },
      );
      await group.addGroupAdmin(user_id, { transaction });
      links.push({
        created: linkTo(base, "community", copy.id),
        parent: linkTo(base, "community", parent.id),
      });
    }
    return links;
  });
}
