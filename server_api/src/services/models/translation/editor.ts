import type { Transaction } from "sequelize";
import models from "../../../models/index.cjs";
import type { Community, Group, Post } from "../../../models/instances.js";
import { groupTextFields } from "./content.js";
import { answerTexts, translationKey } from "./keys.js";

export interface Scope {
  kind: "group" | "community";
  id: number;
}
export class TranslationError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    message: string,
  ) {
    super(message);
  }
}
export function locale(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z]{2,8}(?:[-_][a-zA-Z0-9]{1,8})*$/.test(value)
  )
    throw new TranslationError(400, "Invalid translation language");
  return value;
}
export function contentId(value: unknown) {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    !/^[1-9]\d*$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value))
  )
    throw new TranslationError(400, "Invalid content id");
  return Number(value);
}

const communityFields = ["id", "name", "description"];
const groupFields = ["id", "name", "objectives", "configuration"];
const postFields = ["id", "name", "description", "public_data"];

export function communityTexts(row: Community) {
  return { communityName: row.name, communityContent: row.description };
}
export function groupTexts(row: Group) {
  const conf = row.configuration;
  const aoi = conf?.allOurIdeas?.earl?.configuration;
  const result: Record<string, unknown> = {
    groupName: row.name,
    groupContent: row.objectives,
  };
  for (const key of groupTextFields) {
    if (conf) result[key] = Reflect.get(conf, key);
    if (key === "alternativeTextForNewIdeaButtonHeader") {
      result.aoiWelcomeMessage = aoi?.welcome_message;
      result.aoiWelcomeHtml = aoi?.welcome_html;
    }
  }
  return result;
}
export function postTexts(row: Post) {
  return {
    postName: row.name,
    postContent: row.description,
    postTags: row.public_data?.tags,
    PostAnswer: answerTexts(row.public_data?.structuredAnswersJson).join(""),
  };
}

export async function sourceTexts(
  scope: Scope,
  targetLocale: string,
  transaction?: Transaction,
) {
  const items: Pick<
    YpTranslationTextData,
    "contentId" | "textType" | "originalText" | "indexKey"
  >[] = [];
  const add = (id: number, fields: Record<string, unknown>) => {
    for (const [textType, text] of Object.entries(fields)) {
      if (typeof text !== "string" || !text) continue;
      items.push({
        textType,
        contentId: id,
        originalText: text,
        indexKey: translationKey(textType, id, targetLocale, text),
      });
    }
  };
  if (scope.kind === "community") {
    const community = await models.Community.findByPk(scope.id, {
      attributes: communityFields,
      transaction,
      lock: transaction?.LOCK.SHARE,
    });
    if (!community) throw new TranslationError(404, "Community not found");
    add(scope.id, communityTexts(community));
  }
  const groups = await models.Group.findAll({
    attributes: groupFields,
    transaction,
    lock: transaction?.LOCK.SHARE,
    where:
      scope.kind === "community"
        ? { community_id: scope.id }
        : { id: scope.id },
    order: [["id", "asc"]],
  });
  if (scope.kind === "group" && !groups.length)
    throw new TranslationError(404, "Group not found");
  for (const group of groups) add(group.id, groupTexts(group));
  const posts = await models.Post.findAll({
    attributes: postFields,
    transaction,
    lock: transaction?.LOCK.SHARE,
    where: { group_id: groups.map((g) => g.id) },
    order: [["id", "asc"]],
  });
  for (const post of posts) add(post.id, postTexts(post));
  return { items, groups };
}

export async function listSources(scope: Scope, targetLocale: string) {
  const { items, groups } = await sourceTexts(scope, targetLocale);
  const translated = new Map<string, string>();
  for (let i = 0; i < items.length; i += 500) {
    const keys = items.slice(i, i + 500).map((item) => item.indexKey!);
    const rows = await models.AcTranslationCache.findAll({
      attributes: ["index_key", "content"],
      where: { index_key: keys },
      order: [["id", "asc"]],
    });
    for (const row of rows)
      if (!translated.has(row.index_key))
        translated.set(row.index_key, row.content);
  }
  return {
    items: items.map((item) => ({
      ...item,
      translatedText: translated.get(item.indexKey!),
    })),
    group: scope.kind === "group" ? groups[0] : undefined,
  };
}

export async function scopedPost(
  scope: Scope,
  id: number,
  transaction: Transaction,
) {
  const post = await models.Post.findByPk(id, {
    attributes: postFields,
    transaction,
    lock: true,
    include: [
      {
        model: models.Group,
        attributes: [],
        required: true,
        where:
          scope.kind === "community"
            ? { community_id: scope.id }
            : { id: scope.id },
      },
    ],
  });
  if (!post) throw new TranslationError(403, "Post outside translation scope");
  return post;
}

export async function currentText(
  scope: Scope,
  type: string,
  id: number,
  transaction: Transaction,
) {
  let fields: Record<string, unknown>;
  if (type === "communityName" || type === "communityContent") {
    if (scope.kind !== "community" || scope.id !== id)
      throw new TranslationError(403, "Incorrect community");
    const row = await models.Community.findByPk(id, {
      attributes: communityFields,
      transaction,
      lock: true,
    });
    if (!row) throw new TranslationError(404, "Community not found");
    fields = communityTexts(row);
  } else if (
    ["postName", "postContent", "postTags", "PostAnswer"].includes(type)
  ) {
    const row = await scopedPost(scope, id, transaction);
    fields = postTexts(row);
  } else {
    if (scope.kind === "group" && scope.id !== id)
      throw new TranslationError(403, "Incorrect group");
    const row = await models.Group.findOne({
      attributes: groupFields,
      transaction,
      lock: true,
      where: {
        id,
        ...(scope.kind === "community" && { community_id: scope.id }),
      },
    });
    if (!row)
      throw new TranslationError(403, "Group outside translation scope");
    fields = groupTexts(row);
  }
  const value = fields[type];
  if (!Object.hasOwn(fields, type) || typeof value !== "string" || !value)
    throw new TranslationError(400, "Unsupported translation field");
  return value;
}
