import type { DbId } from "../../../../models/methods.js";
import type { ClientActivityData } from "../../../models/activityTypes.js";
import { send } from "../request.js";

function number(value: DbId | null | undefined) {
  return value ? parseInt(String(value)) : undefined;
}

async function eventProperties(data: ClientActivityData) {
  const { default: models } = await import("../../../../models/index.cjs");
  let groupId = number(data.groupId);
  let communityId: number | null | undefined;
  if (groupId) {
    const group = await models.Group.findByPk(groupId, {
      attributes: ["community_id"],
    });
    communityId = group?.community_id;
  }
  if (!communityId && data.postId) {
    const post = await models.Post.findByPk(data.postId, {
      attributes: ["group_id"],
      include: [
        { model: models.Group, attributes: ["community_id"], required: true },
      ],
    });
    groupId ??= post?.group_id ?? undefined;
    communityId = post?.Group?.community_id;
  }
  communityId ??= number(data.communityId);
  const community = communityId
    ? await models.Community.findByPk(communityId, {
        attributes: ["configuration"],
      })
    : null;
  const { userAutoTranslate, props, userLocale } = data.body;
  return {
    ...(props && typeof props === "object" ? props : {}),
    communityId,
    groupId,
    domainId: number(data.domainId),
    postId: number(data.postId),
    pointId: number(data.pointId),
    userId: number(data.userId) ?? -1,
    userLocale,
    userAutoTranslate:
      typeof userAutoTranslate === "string"
        ? userAutoTranslate.toLowerCase() === "true"
        : userAutoTranslate,
    projectId: community?.configuration?.projectId,
    externalId: community?.configuration?.externalId,
  };
}

export async function addPlausibleEvent(
  name: string,
  data: ClientActivityData,
) {
  const base = process.env.PLAUSIBLE_EVENT_BASE_URL;
  if (!base || !process.env.PLAUSIBLE_API_KEY) return;
  const {
    ipAddress,
    user_agent,
    originalQueryString,
    url = "",
    referrer,
    screen_width,
  } = data.body;
  const props = await eventProperties(data);
  await send(
    {
      url: base + "event/",
      method: "POST",
      headers: {
        "X-Forwarded-For": ipAddress ?? "",
        "User-Agent": user_agent ?? "",
        referer: referrer ?? "",
        "Content-Type": "application/json",
      },
      json: {
        name,
        url:
          originalQueryString && !url.includes("?")
            ? url + "?" + originalQueryString
            : url,
        domain: process.env.PLAUSIBLE_SITE_NAME,
        screen_width: parseInt(String(screen_width)),
        referrer,
        referer: referrer,
        props: JSON.stringify(props),
      },
    },
    [202, 403],
  );
}
