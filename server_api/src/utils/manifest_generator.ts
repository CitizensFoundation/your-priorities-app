import type { Request, Response } from "express";
import models from "../models/index.cjs";
import type { DbId } from "../models/methods.js";
import log from "./loggerTs.js";

const sizes = [512, 384, 256, 192, 180, 152, 144, 96, 48];

function icon(src: string, size: number) {
  return { src, type: "image/png", sizes: `${size}x${size}` };
}

async function icons(imageId?: DbId) {
  if (!imageId)
    return [192, 512].map((size) =>
      icon(`/images/manifest_yp/icon-${size}x${size}.png`, size),
    );
  const image = await models.Image.findByPk(imageId, {
    attributes: ["formats"],
    rejectOnEmpty: true,
  });
  const formats: unknown = JSON.parse(image.formats ?? "null");
  if (!Array.isArray(formats) || !formats.length)
    throw new Error("Missing manifest image formats");
  return sizes.flatMap((size, index) =>
    typeof formats[index] === "string" ? [icon(formats[index], size)] : [],
  );
}

export default async function generateManifest(req: Request, res: Response) {
  try {
    const domain = req.ypDomain;
    const community = req.ypCommunity?.id ? req.ypCommunity : undefined;
    const imageId =
      community?.configuration?.appHomeScreenIconImageId ||
      domain.configuration?.appHomeScreenIconImageId;
    const name = community?.name ?? domain.name;
    const shortName =
      community?.configuration?.appHomeScreenShortName ||
      domain.configuration?.appHomeScreenShortName ||
      name;
    res.json({
      display: "standalone",
      start_url: "/?utm_source=web_app_manifest",
      theme_color: "#103458",
      background_color: "#ffffff",
      orientation: "any",
      icons: await icons(imageId),
      short_name: shortName.slice(0, 12),
      name,
    });
  } catch (error) {
    log.error("Error generating manifest", { error });
    res.status(500).end();
  }
}
