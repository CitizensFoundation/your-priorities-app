import { Op, type Transaction } from "sequelize";
import models from "../../models/index.cjs";
import type { DbId, Done } from "../../models/methods.js";
import type { Community, Group, Point, Post } from "../../models/instances.js";
import { translationKey } from "../models/translation/keys.js";
import {
  communityTexts,
  postTexts,
  groupTexts,
} from "../models/translation/editor.js";
import { storeTranslation } from "./translation_helpers.js";

type Sources = Record<string, unknown>;
async function copyTranslations(
  sourceId: DbId,
  targetId: DbId,
  texts: Sources,
  transaction: Transaction,
  configs: string[] = [],
) {
  const prefixes = Object.entries(texts).flatMap(([type, text]) => {
    if (typeof text !== "string" || !text) return [];
    return [
      { index_key: { [Op.like]: translationKey(type, sourceId, "%", text) } },
    ];
  });
  for (const type of configs)
    prefixes.push({ index_key: { [Op.like]: `${type}-${sourceId}-%-%` } });
  if (!prefixes.length) return;
  const rows = await models.AcTranslationCache.findAll({
    where: { [Op.or]: prefixes },
    attributes: ["index_key", "content"],
    order: [["id", "asc"]],
    transaction,
  });
  for (const row of rows) {
    // Replace just the database ID. Locales such as zh-TW contain a hyphen.
    const parts = row.index_key.split("-");
    parts[1] = String(targetId);
    await storeTranslation(parts.join("-"), row.content, transaction);
  }
}

export function cloneTranslationForPost(
  source: Parameters<typeof postTexts>[0],
  target: Post,
  transaction: Transaction,
) {
  return copyTranslations(source.id, target.id, postTexts(source), transaction);
}
export function cloneTranslationForPoint(
  source: Pick<Point, "id" | "public_data">,
  target: Point,
  text: string,
  transaction: Transaction,
) {
  return copyTranslations(
    source.id,
    target.id,
    {
      pointContent: text,
      pointAdminCommentContent: source.public_data?.admin_comment?.text,
    },
    transaction,
  );
}
export function cloneTranslationForCommunity(
  source: Parameters<typeof communityTexts>[0],
  target: Community,
  transaction: Transaction,
) {
  return copyTranslations(
    source.id,
    target.id,
    communityTexts(source),
    transaction,
  );
}
export function cloneTranslationForGroup(
  source: Parameters<typeof groupTexts>[0],
  target: Group,
  transaction: Transaction,
) {
  return copyTranslations(
    source.id,
    target.id,
    groupTexts(source),
    transaction,
    ["GroupQuestions", "GroupRegQuestions"],
  );
}

export function copyConfigurationTranslations(
  sourceId: DbId,
  targetId: DbId,
  transaction: Transaction,
  includeSurvey: boolean,
) {
  return copyTranslations(
    sourceId,
    targetId,
    {},
    transaction,
    includeSurvey
      ? ["GroupRegQuestions", "GroupQuestions"]
      : ["GroupRegQuestions"],
  );
}

// Compatibility for callers still using the callback API.
export function cloneTranslationForConfig(
  type: "GroupQuestions" | "GroupRegQuestions",
  sourceId: DbId,
  targetId: DbId,
  done: Done,
) {
  models.sequelize
    .transaction((tx) => copyTranslations(sourceId, targetId, {}, tx, [type]))
    .then(() => done(), done);
}
