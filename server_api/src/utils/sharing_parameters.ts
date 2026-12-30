import type { Request } from "express";
import { format } from "node:url";
import models from "../models/index.cjs";

export type SharedType = "domain" | "community" | "group" | "post" | "user";
interface SharedRecord {
  id: number;
  name: string;
  language?: string | null;
  description?: string | null;
  objectives?: string | null;
}

export function getFullUrl(req: Request) {
  let path = req.originalUrl;
  if (path.startsWith("/?_escaped_fragment_="))
    path = path.replace(/[?]_escaped_fragment_=/g, "").replace("//", "/");
  return format({
    protocol: req.protocol,
    host: req.get("host"),
    pathname: path,
  });
}

export function getSplitUrl(req: Request) {
  const escaped = req.url.startsWith("/?_escaped_fragment_=");
  const url = escaped ? req.url.replace(/%2F/gi, "/") : req.url;
  const items = url.split("/");
  const start = escaped ? 2 : 1;
  return { type: items[start], id: items[start + 1]?.split("?")[0], url };
}

export async function getSharingParameters(
  req: Request,
  type: SharedType,
  collection: SharedRecord,
  imageUrl = "",
) {
  const url = getFullUrl(req);
  const parameters = {
    title:
      type === "domain" && url.includes("betrireykjavik.is")
        ? "Betri Reykjavík - " + collection.name
        : collection.name,
    description: (
      collection.description ||
      collection.objectives ||
      ""
    ).replace(/"/g, "'"),
    url,
    imageUrl,
    locale: collection.language || "",
  };
  const content = req.query.utm_content;
  if (typeof content === "string" && /^\d+$/.test(content)) {
    const campaign = await models.Campaign.findOne({
      where: { id: content, [type + "_id"]: collection.id },
      attributes: ["id", "configuration"],
    });
    const config = campaign?.configuration;
    if (typeof config?.shareImageUrl === "string" && config.shareImageUrl)
      parameters.imageUrl = config.shareImageUrl;
    if (
      typeof config?.shareDescriptionText === "string" &&
      config.shareDescriptionText
    )
      parameters.description = config.shareDescriptionText;
  }
  return parameters;
}
