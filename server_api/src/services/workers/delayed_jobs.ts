import models from "../../models/index.cjs";
import { insertActivity } from "../models/ac_activity.js";
import type { DbId } from "../../models/methods.js";
import type {
  ActivityOptions,
  ClientActivityData,
} from "../models/activityTypes.js";
import { addPlausibleEvent } from "../engine/analytics/plausible/events.js";
import { worker, unknownJob } from "./handler.js";
import queue from "./queue.cjs";
import { recountGroupFolder } from "./recount.js";

function id(value: DbId | null | undefined) {
  return value == null ? null : Number(value);
}

// Lock the discussion before its group, then the community. Separate
// reads follow a newly committed parent if the previous lock had to wait.
function insertLocatedActivity(options: ActivityOptions) {
  return models.sequelize.transaction(async (transaction) => {
    const lock = { transaction, lock: transaction.LOCK.SHARE };
    let groupId = id(options.groupId);
    let communityId = id(options.communityId);
    let domainId = id(options.domainId);
    let { userId, actor } = options;
    if (options.postId != null) {
      // A first approval can race the original delayed creation. Serialize
      // those two inserts on the post before resolving the current parents.
      const creation = options.type === "activity.post.new";
      const post = await models.Post.unscoped().findByPk(options.postId, {
        transaction,
        lock: creation
          ? transaction.LOCK.NO_KEY_UPDATE
          : transaction.LOCK.SHARE,
        attributes: ["group_id", "deleted", "user_id"],
      });
      if (!post && !options.pointId) throw new Error("Can't find post");
      if (!post?.group_id || post.deleted) return;
      if (creation) {
        if (
          await models.AcActivity.findOne({
            where: { type: options.type, post_id: Number(options.postId) },
            attributes: ["id"],
            transaction,
          })
        )
          return;
        // Either creation job can outlive anonymization. Rebuild the actor
        // from the locked author, including when the author was removed.
        userId = post.user_id;
        actor = undefined;
      }
      groupId = post.group_id;
      communityId = null;
    }
    if (options.pointId != null) {
      // A move leaves deleted replies behind. Lock the reply after its
      // post and verify ownership before using the post's current group.
      const point = await models.Point.unscoped().findByPk(options.pointId, {
        ...lock,
        attributes: [
          "post_id",
          "group_id",
          "community_id",
          "domain_id",
          "deleted",
          "user_id",
        ],
      });
      if (!point || point.deleted) return;
      // Authorship may have changed while the job waited. Quality events
      // belong to the voter and must keep their own actor.
      if (
        options.type === "activity.point.new" ||
        options.type === "activity.point.comment.new" ||
        options.type === "activity.point.newsStory.new"
      ) {
        userId = point.user_id;
        actor = undefined;
      }
      if (options.postId != null) {
        if (
          point.post_id !== id(options.postId) ||
          (point.group_id != null && point.group_id !== groupId)
        )
          return;
      } else {
        groupId = point.group_id;
        communityId = point.community_id;
        domainId = point.domain_id;
      }
    }
    // Completion notices can refer to a soft-deleted collection.
    const content = options.postId != null || options.pointId != null;
    if (groupId) {
      const group = await models.Group.unscoped().findByPk(groupId, {
        ...lock,
        attributes: ["community_id", "deleted"],
      });
      if (!group || (content && group.deleted)) return;
      // A shared news group has no community. Keep the point's direct key.
      communityId = group.community_id ?? communityId;
      if (options.postId != null && !communityId) return;
    }
    if (communityId) {
      const community = await models.Community.unscoped().findByPk(
        communityId,
        {
          ...lock,
          attributes: ["domain_id", "deleted"],
        },
      );
      if (!community || (content && community.deleted)) return;
      domainId = community.domain_id;
    }
    return insertActivity(
      models,
      { ...options, userId, actor, groupId, communityId, domainId },
      transaction,
    );
  });
}

async function createActivity(options: ActivityOptions) {
  const activity =
    options.postId != null ||
    options.pointId != null ||
    options.groupId != null ||
    options.communityId != null
      ? await insertLocatedActivity(options)
      : await insertActivity(models, options);
  if (activity && activity.type !== "activity.fromApp")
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
    await addPlausibleEvent(eventName(data), data);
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
