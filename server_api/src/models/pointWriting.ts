import { EmptyResultError, type Transaction } from "sequelize";
import { getFingerprintDataFromBody } from "../utils/fingerprint_data.js";
import type { BackendSequelize, ModelRegistry } from "./types.js";
import type { Attributes } from "./attributes.js";
import type { DbId, Done } from "./methods.js";
import type { Point } from "./instances.js";
import type { YpRequest } from "../httpTypes.js";
import type { ModeratedData } from "./documents.js";
import queue from "../services/workers/queue.cjs";

type PointInput = Partial<Attributes["Point"]> & {
  subType?: string;
  context?: Record<string, unknown>;
  communityAccess?: number;
};
export interface CommentInput {
  comment: { content: string };
  parent_point_id?: DbId;
  image_id?: DbId;
  post_id?: number;
}
export type NewsInput = PointInput & {
  point: Pick<Point, "content"> & Partial<Pick<Point, "embed_data">>;
};

export function pointMetadata(
  body: Record<string, unknown> = {},
  existing?: ModeratedData | null,
) {
  const data: ModeratedData = { ...existing };
  const fingerprint = getFingerprintDataFromBody(body, "point");
  if (fingerprint.browserId) data.browserId = fingerprint.browserId;
  if (fingerprint.browserFingerprint)
    data.browserFingerprint = fingerprint.browserFingerprint;
  if (
    !existing ||
    fingerprint.browserId ||
    fingerprint.browserFingerprint ||
    body.pointConf !== undefined
  ) {
    data.browserFingerprintConfidence =
      fingerprint.browserFingerprintConfidence;
  }
  for (const key of [
    "originalQueryString",
    "userLocale",
    "userAutoTranslate",
    "referrer",
    "url",
    "screen_width",
  ]) {
    if (body[key] !== undefined) data[key] = body[key];
  }
  return data;
}

async function resolveGrouping(
  models: ModelRegistry,
  fields: PointInput,
  transaction: Transaction,
) {
  if (fields.post_id) {
    const post = await models.Post.findOne({
      transaction,
      attributes: ["group_id"],
      where: {
        id: fields.post_id,
        ...(fields.group_id && { group_id: fields.group_id }),
      },
      rejectOnEmpty: true,
    });
    if (!post.group_id) throw new EmptyResultError("No group for post");
    fields.group_id = post.group_id;
  }
  if (fields.group_id) {
    const group = await models.Group.findByPk(fields.group_id, {
      transaction,
      attributes: ["community_id"],
      rejectOnEmpty: true,
    });
    if (group.community_id) fields.community_id = group.community_id;
    else if (fields.post_id) throw new Error("No community for post");
  }
  if (fields.community_id) {
    const community = await models.Community.findByPk(fields.community_id, {
      transaction,
      attributes: ["access"],
      include: [{ model: models.Domain, attributes: ["id"], required: true }],
    });
    if (!community?.Domain) throw new Error("No domain for community");
    fields.domain_id = community.Domain.id;
    fields.communityAccess = community.access;
  }
  // The activity access query requires a group even for domain-level content.
  if (
    !fields.group_id &&
    (fields.domain_id ||
      (fields.community_id &&
        fields.communityAccess === models.Community.ACCESS_PUBLIC))
  ) {
    const [group] = await models.Group.findOrCreate({
      transaction,
      where: { name: "hidden_public_group_for_domain_level_points" },
      defaults: { access: models.Group.ACCESS_PUBLIC },
    });
    fields.group_id = group.id;
  }
}

async function commentFields(
  models: ModelRegistry,
  input: CommentInput,
  transaction: Transaction,
) {
  const fields: PointInput = {
    content: input.comment.content,
    post_id: input.post_id,
  };
  if (input.parent_point_id) {
    fields.parent_point_id = Number(input.parent_point_id);
    const parent = await models.Point.findByPk(input.parent_point_id, {
      transaction,
      attributes: ["id", "group_id", "post_id", "community_id", "domain_id"],
    });
    if (parent) {
      fields.group_id = parent.group_id;
      fields.community_id = parent.community_id;
      fields.domain_id = parent.domain_id;
      fields.post_id ||= parent.post_id;
    }
  }
  if (input.image_id) {
    fields.image_id = Number(input.image_id);
    const image = await models.Image.findByPk(input.image_id, {
      transaction,
      attributes: ["id", "user_id"],
      include: [
        {
          model: models.Post,
          as: "PostUserImages",
          attributes: ["id", "group_id"],
        },
      ],
    });
    const post = image?.PostUserImages?.[0];
    if (post) {
      fields.group_id = post.group_id;
      fields.post_id = post.id;
    }
  }
  return fields;
}

export async function insertPoint(
  models: ModelRegistry,
  values: Partial<Attributes["Point"]>,
  transaction: Transaction,
) {
  const point = await models.Point.create(values, { transaction });
  await models.PointRevision.create(
    {
      point_id: point.id,
      name: point.name,
      content: point.content,
      website: point.website,
      embed_data: point.embed_data,
      user_id: point.user_id,
      status: point.status,
      value: point.value,
      ip_address: point.ip_address,
      user_agent: point.user_agent,
    },
    { transaction },
  );
  return point;
}

export async function savePoint(
  sequelize: BackendSequelize,
  req: YpRequest,
  input: CommentInput | NewsInput,
  done: Done<Point>,
) {
  const { models } = sequelize;
  let point: Point;
  let fields: PointInput;
  const comment = "comment" in input;
  try {
    if (!req.user) throw new Error("Point requires an author");
    const userId = req.user.id;
    ({ point, fields } = await sequelize.transaction(async (transaction) => {
      let fields: PointInput;
      if (comment) fields = await commentFields(models, input, transaction);
      else {
        const { point: story, ...options } = input;
        fields = {
          ...options,
          content: story.content,
          embed_data: story.embed_data,
        };
      }
      await resolveGrouping(models, fields, transaction);
      const point = await insertPoint(
        models,
        {
          ...fields,
          user_id: userId,
          content_type: comment
            ? models.Point.CONTENT_COMMENT
            : models.Point.CONTENT_NEWS_STORY,
          value: 0,
          status: "published",
          user_agent: req.useragent?.source,
          ip_address: req.clientIp,
          data: pointMetadata(
            req.body,
            comment ? undefined : (fields.data ?? {}),
          ),
        },
        transaction,
      );
      return { point, fields };
    }));
    if (comment || fields.subType !== "bulkOperation") {
      queue.add(
        "process-moderation",
        { type: "estimate-point-toxicity", pointId: point.id },
        "high",
      );
    }
  } catch (error) {
    return done(error);
  }
  models.AcActivity.createActivity(
    {
      type: comment
        ? "activity.point.comment.new"
        : "activity.point.newsStory.new",
      userId: point.user_id,
      pointId: point.id,
      ...(comment
        ? { imageId: fields.image_id }
        : { subType: fields.subType || null, context: fields.context || null }),
      domainId: fields.domain_id,
      groupId: fields.group_id || 1,
      communityId: fields.community_id,
      postId: fields.post_id,
      access: models.AcActivity.ACCESS_PUBLIC,
    },
    (error) => done(error, point),
  );
}
