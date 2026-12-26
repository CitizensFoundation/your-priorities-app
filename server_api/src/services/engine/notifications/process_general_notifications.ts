import { Op } from "sequelize";
import escape from "lodash/escape.js";
import models from "../../../models/index.cjs";
import type { Point } from "../../../models/instances.js";
import i18n from "../../utils/i18n.js";
import truncate from "../../utils/truncate_text.js";
import queue from "../../workers/queue.cjs";
import { type Delivery, address, text } from "./delivery.js";

const link = (url: string, label = url) =>
  `<a href="${escape(url)}">${escape(label)}</a>`;
const ids = (value: unknown) =>
  Array.isArray(value) ? value.map(Number).filter(Number.isSafeInteger) : [];

function pointLinks(points: Point[], base: string) {
  const groups = new Map<string, string[]>();
  for (const point of points) {
    const parent = point.Post ?? point.Group ?? point.Community;
    if (!parent) continue;
    const path = point.post_id
      ? "/post/" + point.post_id
      : point.group_id
        ? "/group/" + point.group_id + "/news"
        : "/community/" + point.community_id + "/news";
    const links = groups.get(parent.name) ?? [];
    links.push(
      link(
        base + path + "/" + point.id,
        truncate(
          point.content ?? point.PointRevisions?.[0]?.content ?? "Unknown",
          80,
        ),
      ),
    );
    groups.set(parent.name, links);
  }
  return [...groups]
    .map(
      ([name, links]) =>
        `<br><b>${escape(name)}</b><br>\n${links.join("<br>\n")}<br>\n`,
    )
    .join("");
}

export async function processGeneralNotification(delivery: Delivery) {
  const { activity, domain, community, group, user } = delivery;
  const object = activity.object;
  if (object?.sendEmail !== true) return;
  const forGroup = object.type === "groupContentToBeAnonymized";
  if (!forGroup && object.type !== "communityContentToBeAnonymized") return;
  if (!community || !domain || !user || (forGroup && !group))
    throw new Error("Missing general notification context");
  const base = `https://${community.hostname || "app"}.${domain.domain_name}`;
  const t = i18n.getFixedT(
    user.default_locale ||
      community.default_locale ||
      domain.default_locale ||
      "en",
  );
  const [posts, points] = await Promise.all([
    models.Post.findAll({
      where: { user_id: user.id, id: { [Op.in]: ids(object.postIds) } },
      attributes: ["id", "name"],
    }),
    models.Point.findAll({
      where: { user_id: user.id, id: { [Op.in]: ids(object.pointIds) } },
      attributes: ["id", "content", "post_id", "group_id", "community_id"],
      include: [
        { model: models.Post, attributes: ["id", "name"], required: false },
        { model: models.Group, attributes: ["id", "name"], required: false },
        {
          model: models.Community,
          attributes: ["id", "name"],
          required: false,
        },
        {
          model: models.PointRevision,
          required: false,
          attributes: ["id", "content"],
        },
      ],
      order: [[models.PointRevision, "created_at", "asc"]],
    }),
  ]);
  let body =
    t(
      forGroup
        ? "notification.groupContentToBeAnonymized"
        : "notification.communityContentToBeAnonymized",
    ) + "<br><br>\n";
  if (posts.length) {
    body += "<br><b>" + t("yourPosts") + "</b><br>\n";
    for (const post of posts)
      body += link(base + "/post/" + post.id, post.name) + "<br>\n";
    body += "<br>\n";
  }
  for (const [heading, items] of [
    ["yourPoints", points.filter((p) => p.post_id && p.Post)],
    [
      "yourGroupPoints",
      points.filter((p) => !p.post_id && p.group_id && p.Group),
    ],
    [
      "yourCommunityPoints",
      points.filter((p) => !p.post_id && !p.group_id && p.Community),
    ],
  ] as const) {
    if (items.length)
      body +=
        "<b>" + t(heading) + "</b><br>\n" + pointLinks(items, base) + "<br>\n";
  }
  const name = text(object.name);
  queue.add(
    "send-one-email",
    {
      ...address(delivery),
      subject: {
        translateToken: "notification.contentToBeAnonymized",
        contentName: name,
      },
      template: "general_user_notification",
      group: group ? { id: group.id, name: group.name } : undefined,
      header: name,
      content: body,
      link: link(forGroup ? base + "/group/" + group?.id : base),
    },
    "high",
  );
}
