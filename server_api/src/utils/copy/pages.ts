import type { Transaction } from "sequelize";
import type { Community, Group } from "../../models/instances.js";
import type { Done } from "../../models/methods.js";
import models from "../../models/index.cjs";
import { fields, withCallback } from "./context.js";

export async function copyPages(
  source: Pick<Community | Group, "id" | "configuration">,
  target: Community | Group,
  scope: "community_id" | "group_id",
  transaction: Transaction,
) {
  const pages = await models.Page.findAll({
    where: {
      [scope]: source.id,
      ...(scope === "community_id" && { group_id: null }),
    },
    order: [["id", "asc"]],
    transaction,
  });
  const welcome = Number(source.configuration?.welcomePageId);
  let welcomePageId: number | undefined;
  for (const row of pages) {
    const page = await models.Page.create(
      {
        ...fields(row.toJSON()),
        group_id: null,
        community_id: null,
        domain_id: null,
        [scope]: target.id,
      },
      { transaction },
    );
    if (welcome === row.id) welcomePageId = page.id;
  }
  if (source.configuration?.welcomePageId) {
    target.configuration = { ...target.configuration, welcomePageId };
    await target.save({ transaction });
  }
}

export function clonePagesForGroup(source: Group, target: Group, done?: Done) {
  return withCallback(
    models.sequelize.transaction((tx) =>
      copyPages(source, target, "group_id", tx),
    ),
    done,
  );
}
export function clonePagesForCommunity(
  source: Community,
  target: Community,
  done?: Done,
) {
  return withCallback(
    models.sequelize.transaction((tx) =>
      copyPages(source, target, "community_id", tx),
    ),
    done,
  );
}
