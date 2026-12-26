import models from "../../models/index.cjs";
import type { DbId } from "../../models/methods.js";
import type {
  ActivityOptions,
  ClientActivityData,
} from "../models/activityTypes.js";
import plausible from "../engine/analytics/plausible/manager.cjs";
import { worker, unknownJob } from "./handler.js";
import queue from "./queue.cjs";
import { recountGroupFolder } from "./recount.js";

function id(value: DbId | null | undefined) {
  return value == null ? null : Number(value);
}

async function postLocation(options: ActivityOptions) {
  const groupId = id(options.groupId);
  const communityId = id(options.communityId);
  if (options.postId == null || (groupId && communityId))
    return { groupId, communityId };
  if (groupId) {
    const group = await models.Group.findByPk(groupId, {
      attributes: ["id", "community_id"],
    });
    if (!group) throw new Error("Can't find group");
    return { groupId, communityId: group.community_id };
  }
  const post = await models.Post.findByPk(options.postId, {
    attributes: ["id", "group_id"],
    include: [{ model: models.Group, attributes: ["id", "community_id"] }],
  });
  if (!post?.Group) throw new Error("Can't find post");
  return { groupId: post.Group.id, communityId: post.Group.community_id };
}

async function createActivity(options: ActivityOptions) {
  const actor = { ...options.actor };
  const object = { ...options.object };
  if (options.userId) actor.userId = options.userId;
  for (const key of [
    "domainId",
    "communityId",
    "groupId",
    "postId",
    "pointId",
    "endorsementId",
    "pointQualityId",
    "ratingId",
  ] as const) {
    if (options[key]) object[key] = options[key];
  }
  const { groupId, communityId } = await postLocation(options);
  const activity = await models.AcActivity.create({
    type: options.type,
    status: "active",
    sub_type: options.subType,
    actor,
    object,
    context: options.context ?? {},
    user_id: id(options.userId),
    domain_id: id(options.domainId),
    community_id: communityId,
    group_id: groupId,
    post_id: id(options.postId),
    point_id: id(options.pointId),
    post_status_change_id: id(options.postStatusChangeId),
    access: Number.isFinite(Number(options.access))
      ? Number(options.access)
      : models.AcActivity.ACCESS_PRIVATE,
  });
  if (activity.type !== "activity.fromApp")
    queue.add("process-activity", activity, "high");
}

export function eventName({ body }: ClientActivityData) {
  return body.type === "pageview" || body.useTypeNameUnchanged || !body.object
    ? body.type
    : `${body.object} - ${body.type}`;
}

async function clientActivity(data: ClientActivityData) {
  const { body } = data;
  await models.AcClientActivity.create({
    type: "activity.fromApp",
    sub_type: body.type,
    actor: { appActor: body.actor },
    object: { name: body.object, target: body.target },
    context: {
      pathName: body.path_name,
      name: body.context,
      eventTime: body.event_time,
      sessionId: body.sessionId,
      userAgent: body.user_agent,
      userLocale: body.userLocale,
      userAutoTranslate: body.userAutoTranslate,
      server_timestamp: body.server_timestamp,
      url: body.url,
      screenWidth: body.screen_width,
      referrer: body.referrer,
      ipAddress: body.ipAddress,
      object: body.object,
      type: body.type,
      useTypeNameUnchanged: body.useTypeNameUnchanged,
      originalQueryString: body.originalQueryString,
      props: body.props,
    },
    user_id: id(data.userId),
    domain_id: id(data.domainId),
    community_id: id(data.communityId),
    group_id: data.groupId ? parseInt(String(data.groupId)) : null,
    post_id: data.postId ? parseInt(String(data.postId)) : null,
  });
  if (process.env.PLAUSIBLE_API_KEY)
    await plausible.addPlausibleEvent(eventName(data), data);
}

export default worker<"delayed-job">(async (job) => {
  switch (job.type) {
    case "create-priority-activity":
      return createActivity(job.workData);
    case "create-activity-from-app":
      return clientActivity(job.workData);
    case "recount-group-folder":
      return recountGroupFolder(job.groupId);
    default:
      return unknownJob(job);
  }
});
