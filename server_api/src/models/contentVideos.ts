import { Op } from "sequelize";
import type { ModelRegistry } from "./types.js";
import type { Video } from "./instances.js";
import type { DbId, Done } from "./methods.js";
import log from "../utils/loggerTs.js";

type Alias = "PostVideos" | "PointVideos";

export interface VideoOwner {
  id: number;
  dataValues: { id: number } & Partial<Record<Alias, AttachedVideo[]>>;
}
export type AttachedVideo = Pick<
  Video,
  "id" | "formats" | "viewable" | "created_at" | "public_meta"
> &
  Partial<Record<Alias, { id: number }[]>>;

export async function loadVideos(
  models: ModelRegistry,
  alias: Alias,
  ids: DbId[],
  done: Done<AttachedVideo[]>,
) {
  let videos: AttachedVideo[];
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
          association: alias,
          where: { id: { [Op.in]: ids } },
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

export function attachedVideos(owner: VideoOwner | undefined, alias: Alias) {
  return owner?.dataValues[alias];
}

export function setVideos(
  models: ModelRegistry,
  alias: Alias,
  records: VideoOwner[],
  done: Done,
) {
  loadVideos(
    models,
    alias,
    records.map((record) => record.id),
    (error, videos) => {
      if (error) return done(error);
      if (videos) attachVideos(alias, records, videos);
      done();
    },
  );
}

// Activity feeds serialize the included record via dataValues. Detail views also
// use its model property, so keep the same list on both without appending twice.
export function attachVideos(
  alias: Alias,
  records: VideoOwner[],
  videos: AttachedVideo[],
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
    const items = (record.dataValues[alias] ??= []);
    items.push(video);
    if (!activity) Object.assign(record, { [alias]: items });
  }
}
