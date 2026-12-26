import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import { loadPointWithAll } from "./details.js";
import { addRevision, recordPointActivity } from "./revisions.js";
import { sendPointOrError } from "./responses.js";

export class PointEditingController {
  static readonly update: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const point = await models.Point.findByPk(req.params.pointId);
      if (!point) return res.sendStatus(404);
      if (
        (point.counter_quality_up ?? 0) + (point.counter_quality_down ?? 0) >
        5
      )
        return res.sendStatus(401);
      await addRevision(req, point, req.body.content || "");
      queue.add(
        "process-similarities",
        { type: "update-collection", pointId: point.id },
        "low",
      );
      await recordPointActivity(req, point, "activity.point.edited");
      const loaded = await loadPointWithAll(point.id);
      if (loaded.PointRevisions?.at(-1)?.content)
        queue.add(
          "process-moderation",
          { type: "estimate-point-toxicity", pointId: point.id },
          "high",
        );
      res.send(loaded);
    } catch (error) {
      sendPointOrError(res, null, "edit", req.user, error);
    }
  };

  static readonly remove: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const point = await models.Point.findByPk(req.params.id, {
        include: [{ model: models.Post, required: false }],
      });
      if (!point) return res.sendStatus(404);
      await point.update({ deleted: true });
      queue.add(
        "process-similarities",
        { type: "update-collection", pointId: point.id },
        "low",
      );
      queue.add(
        "process-deletion",
        {
          type: "delete-point-content",
          pointId: point.id,
          userId: req.user.id,
        },
        "critical",
      );
      const post = point.Post;
      if (post) {
        await completed((done) =>
          post.updateAllExternalCounters(req, "down", "counter_points", done),
        );
        await post.decrement("counter_points");
      }
      res.sendStatus(200);
    } catch (error) {
      sendPointOrError(res, null, "delete", req.user, error);
    }
  };
}
