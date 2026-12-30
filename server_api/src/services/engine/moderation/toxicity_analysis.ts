import models from "../../../models/index.cjs";
import type { ModerationJob } from "../../workers/jobTypes.js";
import { completed } from "../../../utils/callback.js";
import { targetId } from "../content/target.js";
import {
  type Analyze,
  moderationScores,
  perspective,
} from "./perspective_api_client.js";
import { moderationText } from "./moderationText.js";
import { severity, toxicityEvent } from "./toxicityEvents.js";

const groupJoin = () => ({
  model: models.Group,
  attributes: ["id", "access"] as const,
  required: false,
  include: [
    {
      model: models.Community,
      attributes: ["id", "access"] as const,
      required: false,
      include: [
        { model: models.Domain, attributes: ["id"] as const, required: false },
      ],
    },
  ],
});
const author = () => ({
  model: models.User,
  attributes: ["id", "age_group"] as const,
  required: false,
});

async function subject(job: ModerationJob) {
  switch (job.type) {
    case "estimate-post-toxicity":
      return models.Post.unscoped().findOne({
        where: { id: targetId(job.postId, "postId"), deleted: false },
        include: [groupJoin(), author()],
      });
    case "estimate-point-toxicity":
      return models.Point.unscoped().findOne({
        where: { id: targetId(job.pointId, "pointId"), deleted: false },
        include: [
          groupJoin(),
          author(),
          {
            model: models.PointRevision,
            required: false,
            attributes: ["id", "content"],
          },
          {
            model: models.Post.unscoped(),
            required: false,
            attributes: ["id"],
            include: [groupJoin()],
          },
        ],
        order: [
          [models.PointRevision, "created_at", "asc"],
          [models.PointRevision, "id", "asc"],
        ],
      });
    case "estimate-collection-toxicity": {
      const id = targetId(job.collectionId, "collectionId");
      if (job.collectionType === "group")
        return models.Group.findByPk(id, {
          attributes: [
            "id",
            "name",
            "objectives",
            "language",
            "data",
            "deleted",
          ],
        });
      if (job.collectionType === "community")
        return models.Community.findByPk(id, {
          attributes: [
            "id",
            "name",
            "description",
            "language",
            "data",
            "deleted",
          ],
        });
      throw new Error("Unknown moderation collection");
    }
    default:
      throw new Error("Unknown toxicity job");
  }
}

export type Subject = NonNullable<Awaited<ReturnType<typeof subject>>>;
export type Contribution = Extract<
  Subject,
  { official_status: unknown } | { post_status_change_id: unknown }
>;

function contribution(model: Subject): model is Contribution {
  return "official_status" in model || "post_status_change_id" in model;
}

function doNotStore(model: Subject) {
  // Keep the public contribution rule and the explicit age exclusions.
  // Do not allow storage for collections or missing access/author information.
  if (!contribution(model) || !model.User) return true;
  const age = model.User.age_group;
  return (
    age === "0-12" ||
    age === "0" ||
    model.Group?.access !== 0 ||
    model.Group.Community?.access !== 0
  );
}

export async function estimateToxicity(job: ModerationJob, analyze?: Analyze) {
  if (!analyze) {
    const key = process.env.GOOGLE_PERSPECTIVE_API_KEY;
    if (!key) return;
    analyze = perspective(key);
  }
  const model = await subject(job);
  if (!model) return;
  const text = await moderationText(model);
  if (!text?.trim()) return;
  const result = await analyze(text, doNotStore(model));
  if (!result) return;
  const scores = moderationScores(result);
  if (scores.toxicityScore === undefined) return;
  // Merge with reports that arrived while translation and scoring ran.
  await model.reload();
  if (model.deleted) return;
  model.data = {
    ...model.data,
    moderation: {
      ...model.data?.moderation,
      ...scores,
      rawToxicityResults: result,
      textUsedForScore: text,
    },
  };
  await model.save({ fields: ["data"] });
  if (contribution(model)) toxicityEvent(model, scores);
  const level = severity(scores.toxicityScore);
  if (level === "low") return;
  const context = { disableNotification: level !== "high" };
  await completed((done) => {
    if ("post_status_change_id" in model)
      model.report(context, "perspectiveAPI", model.Post, done);
    else model.report(context, "perspectiveAPI", done);
  });
}
