import type { Request } from "express";
import models from "../../models/index.cjs";
import type { Community, Group, Image } from "../../models/instances.js";
import { resultOf } from "../../utils/callback.js";
import { getSharingParameters } from "../../utils/sharing_parameters.js";
import log from "../../utils/loggerTs.js";

export const limit = 1000;
export function pagination(
  path: string,
  label: string,
  offset: number,
  result: { count: number; rows: unknown[] },
) {
  const left = Math.max(0, result.count - offset - result.rows.length);
  return {
    moreUrl: left ? path + "?" + label + "Offset=" + (offset + limit) : null,
    moreText: "More " + label + " (" + left + ")",
  };
}

export function images<K extends string>(as: K) {
  return {
    attributes: ["id", "formats"] as const,
    model: models.Image,
    as,
    required: false,
  };
}
export function firstImage(
  ...levels: (Pick<Image, "formats">[] | undefined)[]
) {
  for (const items of levels) {
    const formats = items?.[0]?.formats;
    if (!formats) continue;
    try {
      const first = JSON.parse(formats)?.[0];
      if (typeof first === "string" && first) return first;
    } catch {
      continue;
    }
  }
  return "";
}

type DirectoryRecord =
  | Pick<Group, "id" | "name" | "language" | "objectives">
  | Pick<Community, "id" | "name" | "language" | "description">;
async function translate(
  req: Request,
  record: DirectoryRecord,
  type: "community" | "group",
) {
  const targetLanguage = req.query.locale || req.query.l;
  if (
    typeof targetLanguage !== "string" ||
    !targetLanguage ||
    !(req.query.startAutoTranslate || req.query.t)
  )
    return;
  const get = (textType: string) =>
    resultOf<{ content: string | null }>((done) =>
      models.AcTranslationCache.getTranslation(
        { query: { targetLanguage, textType } },
        record,
        done,
      ),
    );
  try {
    const title = await get(type + "Name");
    const content = await get(type + "Content");
    if (title?.content) record.name = title.content;
    if (content?.content) {
      if ("objectives" in record) record.objectives = content.content;
      else record.description = content.content;
    }
  } catch (error) {
    log.warn("Could not translate public page", { error });
  }
}

export async function pageDetails(
  req: Request,
  type: "domain" | "community" | "group",
  record: Parameters<typeof getSharingParameters>[2],
  imageUrl: string,
) {
  const data = await getSharingParameters(req, type, record, imageUrl);
  return {
    ...data,
    descriptionText: data.description,
    subItemPoints: [],
    contentType: type === "domain" ? undefined : "article",
  };
}

export async function translatedDetails(
  req: Request,
  type: "community" | "group",
  record: DirectoryRecord,
  imageUrl: string,
) {
  await translate(req, record, type);
  return pageDetails(req, type, record, imageUrl);
}
