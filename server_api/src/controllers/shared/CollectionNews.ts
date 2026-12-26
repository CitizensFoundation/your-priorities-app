import models from "../../models/index.cjs";
import type { Point } from "../../models/instances.js";
import { EmptyResultError } from "sequelize";
import type { NewsInput } from "../../models/pointWriting.js";
import { resultOf } from "../../utils/callback.js";
import { action } from "./action.js";

type Collection = "group" | "community" | "domain";

function readId(value: unknown) {
  if (typeof value !== "number" && typeof value !== "string") return;
  if (!/^\d+$/.test(String(value))) return;
  const id = Number(value);
  if (id > 0 && Number.isSafeInteger(id)) return id;
}

export class CollectionNews {
  static create(scope: Collection | "post") {
    return action(scope, "news story", async (req, res) => {
      const collection = scope === "post" ? "group" : scope;
      const id = readId(req.params[collection + "Id"]);
      const story = req.body?.point;
      if (!id || typeof story?.content !== "string" || !story.content.trim())
        return res.sendStatus(400);

      // Only the URL passed the collection permission check. Keep the client's
      // optional ID echo, but never accept model flags or bulk actions here.
      const key = collection + "_id";
      const echo = req.body[key];
      if (echo != null && readId(echo) !== id) return res.sendStatus(400);
      const input: NewsInput = {
        [key]: id,
        point: { content: story.content, embed_data: story.embed_data },
      };
      if (scope === "post") {
        input.post_id = readId(req.body.post_id);
        if (!input.post_id) return res.sendStatus(400);
      } else if (req.body.post_id != null) return res.sendStatus(400);

      try {
        const point = await resultOf<Point>((done) =>
          models.Point.createNewsStory(req, input, done),
        );
        if (scope === "group") return res.send({ point_id: point?.id ?? null });
        res.sendStatus(200);
      } catch (error) {
        if (error instanceof EmptyResultError) return res.sendStatus(404);
        throw error;
      }
    });
  }

  static removeActivity(scope: Collection) {
    return action(scope, "delete activity", async (req, res) => {
      const activity = await models.AcActivity.findOne({
        where: {
          [scope + "_id"]: req.params[scope + "Id"],
          id: req.params.activityId,
        },
      });
      if (!activity) return res.sendStatus(404);
      await activity.update({ deleted: true });
      res.send({ activityId: activity.id });
    });
  }

  static readonly domainNews = action("domain", "news", async (req, res) => {
    const news = await models.AcActivity.findOne({
      where: { domain_id: req.params.id },
      order: [["created_at", "asc"]],
    });
    if (!news) return res.sendStatus(404);
    res.send(news);
  });
}
