import { Op } from "sequelize";
import type { ModelRegistry } from "./types.js";
import type { Post, Point, Video } from "./instances.js";
import type { DbId, Done } from "./methods.js";
import log from "../utils/loggerTs.js";

type Alias = "PostVideos" | "PointVideos";

export async function loadVideos(
  models: ModelRegistry,
  alias: Alias,
  ids: DbId[],
  done: Done<Video[]>,
) {
  let videos: Video[];
  try {
    videos = await models.Video.findAll({
      attributes: ["id", "formats", "viewable", "created_at", "public_meta"],
      include: [
        {
          model: models.Image,
          as: "VideoImages",
          attributes: ["formats", "created_at"],
          required: false,
        },
        {
          model: alias === "PostVideos" ? models.Post : models.Point,
          where: { id: { [Op.in]: ids } },
          as: alias,
          required: true,
          attributes: ["id"],
        },
      ],
      order: [
        [{ model: models.Image, as: "VideoImages" }, "created_at", "asc"],
      ],
    });
    videos.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  } catch (error) {
    return done(error);
  }
  done(null, videos);
}

// Activity feeds serialize the included record via dataValues. Detail views also
// use its model property, so keep the same list on both without appending twice.
export function attachVideos<T extends Alias>(
  alias: T,
  records: (T extends "PostVideos" ? Post : Point)[],
  videos: Video[],
  activity = false,
) {
  const byId = new Map(records.map((record) => [record.id, record]));
  for (const video of videos) {
    const id = video[alias]?.[0]?.id;
    const record = id && byId.get(id);
    if (!record) {
      log.error("Cannot match video to " + alias);
      continue;
    }
    const values = record.dataValues as typeof record.dataValues &
      Partial<Record<Alias, Video[]>>;
    const items: Video[] = values[alias] ?? [];
    items.push(video);
    Object.assign(record.dataValues, { [alias]: items });
    if (!activity) Object.assign(record, { [alias]: items });
  }
}
