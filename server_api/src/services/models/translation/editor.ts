import { Op, type Transaction } from "sequelize";
import {
  ContentChanged,
  selectCommunityGroups,
} from "../../../utils/contentSelection.js";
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

const communityFields = ["id", "name", "description"] as const;
const groupFields = ["id", "name", "objectives", "configuration"] as const;
const postFields = ["id", "name", "description", "public_data"] as const;

export function communityTexts(
  row: Pick<Community, (typeof communityFields)[number]>,
) {
  return { communityName: row.name, communityContent: row.description };
}
export function groupTexts(row: Pick<Group, (typeof groupFields)[number]>) {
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
export function postTexts(row: Pick<Post, (typeof postFields)[number]>) {
  return {
    postName: row.name,
    postContent: row.description,
    postTags: row.public_data?.tags,
    PostAnswer: answerTexts(row.public_data?.structuredAnswersJson).join(""),
  };
}

function sourcePosts(group_id: number[], transaction?: Transaction) {
  return models.Post.findAll({
    attributes: postFields,
    transaction,
    lock: transaction?.LOCK.SHARE,
    where: { group_id },
    order: [["id", "asc"]],
  });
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
  // The replacement command needs a stable set of current translation keys.
  // Discover the scope without locking it, then take the same lock order
  // as moves and deletions: posts, ordinary groups, folders and community.
  const selected =
    transaction && scope.kind === "community"
      ? await selectCommunityGroups(models, scope.id, transaction)
      : undefined;
  const ids = selected?.ids ?? [scope.id];
  const locked = transaction ? await sourcePosts(ids, transaction) : undefined;
  if (selected && transaction) await selected.lock(transaction.LOCK.SHARE);

  if (scope.kind === "community") {
    const community = await models.Community.findByPk(scope.id, {
      attributes: communityFields,
      transaction,
    });
    if (!community) throw new TranslationError(404, "Community not found");
    add(scope.id, communityTexts(community));
  }
  const groups = await models.Group.findAll({
    attributes: groupFields,
    transaction,
    lock: scope.kind === "group" ? transaction?.LOCK.SHARE : undefined,
    where: selected
      ? { id: selected.ids }
      : scope.kind === "community"
        ? { community_id: scope.id }
        : { id: scope.id },
    order: [["id", "asc"]],
  });
  if (scope.kind === "group" && !groups.length)
    throw new TranslationError(404, "Group not found");
  for (const group of groups) add(group.id, groupTexts(group));
  // Locked posts cannot leave. If another arrived, release the parent
  // locks and restart before locking or writing any translation cache rows.
  if (
    locked &&
    locked.length !==
      (await models.Post.count({ where: { group_id: ids }, transaction }))
  )
    throw new ContentChanged();
  const posts = locked ?? (await sourcePosts(groups.map((g) => g.id)));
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

async function scopedPost(
  scope: Scope,
  id: number,
  transaction: Transaction,
  textType: keyof ReturnType<typeof postTexts>,
) {
  // Survey responses are deliberately stored as blocked posts. Only an
  // answer edit can use this exception to the published-post scope.
  const eligible =
    textType === "PostAnswer"
      ? {
          [Op.or]: [
            { status: "published" },
            { status: "blocked", content_type: models.Post.CONTENT_SURVEY },
          ],
        }
      : { status: "published" };
  const post = await models.Post.unscoped().findOne({
    attributes: [...postFields, "group_id"],
    where: {
      id,
      deleted: false,
      ...eligible,
      ...(scope.kind === "group" && { group_id: scope.id }),
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  // A community transfer can commit while this request waits on the post.
  // Recheck and pin its current group before writing the translation.
  const group =
    post?.group_id &&
    (await models.Group.findOne({
      attributes: ["id"],
      where: {
        id: post.group_id,
        ...(scope.kind === "community" && { community_id: scope.id }),
      },
      transaction,
      lock: transaction.LOCK.SHARE,
    }));
  if (!post || !group)
    throw new TranslationError(403, "Post outside translation scope");
  return post;
}

export async function scopedAnswers(
  scope: Scope,
  id: number,
  transaction: Transaction,
) {
  const post = await scopedPost(scope, id, transaction, "PostAnswer");
  return answerTexts(post.public_data?.structuredAnswersJson);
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
    type === "postName" ||
    type === "postContent" ||
    type === "postTags" ||
    type === "PostAnswer"
  ) {
    const row = await scopedPost(scope, id, transaction, type);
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
