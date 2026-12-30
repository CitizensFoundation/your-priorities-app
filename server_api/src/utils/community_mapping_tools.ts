import models from "../models/index.cjs";
import type { DbId } from "../models/methods.js";
import type { Community, Group } from "../models/instances.js";
import truncate from "../services/utils/truncate_text.js";
import { resultOf } from "./callback.js";
import log from "./loggerTs.js";

interface MapNode {
  name: string;
  link?: string;
  type?: "Community";
  children: MapNode[];
}

async function label(
  record: Pick<Community | Group, "id" | "name">,
  type: "communityName" | "groupName",
  targetLanguage?: string,
) {
  if (!targetLanguage) return record.name;
  try {
    const translated = await resultOf<{ content: string | null }>((done) =>
      models.AcTranslationCache.getTranslation(
        { query: { textType: type, targetLanguage } },
        record,
        done,
      ),
    );
    return translated?.content || record.name;
  } catch (error) {
    log.info("No translation for community map entry", { error });
    return record.name;
  }
}

async function communityNode(
  id: DbId,
  targetLocale: string | undefined,
  ancestors: Set<number>,
): Promise<MapNode> {
  const community = await models.Community.findByPk(id, {
    attributes: ["id", "name"],
    include: [
      {
        model: models.Group,
        attributes: ["id", "name", "configuration"],
        required: false,
      },
    ],
  });
  if (!community) return { name: "Not found community id " + id, children: [] };
  const name = await label(community, "communityName", targetLocale);
  const node: MapNode = {
    name: truncate(name, 25) + ` (C-${community.id})`,
    link: "/community/" + community.id,
    type: "Community",
    children: [],
  };
  // A linked community can point back up the tree. Show that link as a leaf
  // and continue to expand independent branches.
  if (ancestors.has(community.id)) return node;
  const path = new Set(ancestors).add(community.id);
  for (const group of community.Groups ?? []) {
    const linked = group.configuration?.actAsLinkToCommunityId;
    if (linked) {
      node.children.push(await communityNode(linked, targetLocale, path));
    } else {
      const name = await label(group, "groupName", targetLocale);
      node.children.push({
        name: truncate(name, 25) + ` (G-${group.id})`,
        link: "/group/" + group.id,
        children: [],
      });
    }
  }
  return node;
}

export async function getMapForCommunity(
  id: DbId,
  options: { targetLocale?: string } = {},
) {
  return communityNode(id, options.targetLocale, new Set());
}
