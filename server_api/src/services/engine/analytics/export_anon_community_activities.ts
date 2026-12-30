import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Op } from "sequelize";
import { argument, positiveInt, runCommand } from "../../../scripts/command.js";
import type { Database } from "../../../models/types.js";
import type { TranslationSource } from "../../models/translation/types.js";
import { resultOf } from "../../../utils/callback.js";

const eventTypes = [
  "activity.post.new",
  "activity.post.opposition.new",
  "activity.post.endorsement.new",
  "activity.point.new",
  "activity.point.helpful.new",
  "activity.point.unhelpful.new",
];

function identifiers() {
  const ids = new Map<number, string>();
  return (id: number) => {
    const existing = ids.get(id);
    if (existing) return existing;
    const alias = randomBytes(16).toString("hex");
    ids.set(id, alias);
    return alias;
  };
}

function quote(text: string) {
  const clean = text
    .replace(/[\r\n]/g, " ")
    .replace(/"/g, '""')
    .trim();
  return '"' + (/^[=+\-@]/.test(clean) ? "'" : "") + clean + '"';
}

async function translate(
  models: Database,
  textType: string,
  row: TranslationSource & { id: number },
) {
  try {
    const value = await resultOf<{ content: string | null }>((done) =>
      models.AcTranslationCache.getTranslation(
        { query: { textType, targetLanguage: "en" } },
        row,
        done,
      ),
    );
    return value?.content ?? "no translation";
  } catch {
    return "no translation";
  }
}

/** IDs are local to this export. Post and point text can still identify people. */
export async function communityCsv(
  communityId: number,
  translation?: (
    textType: string,
    row: TranslationSource & { id: number },
  ) => Promise<string>,
) {
  const { default: models } = await import("../../../models/index.cjs");
  const english = translation ?? translate.bind(null, models);
  const community = await models.Community.findByPk(communityId, {
    attributes: ["id"],
    rejectOnEmpty: true,
    include: [
      {
        model: models.User,
        attributes: ["id"],
        as: "CommunityUsers",
        through: { attributes: [] },
        required: true,
      },
    ],
  });
  const users = ["Id"];
  const activities = ["Id,Date,Type,PointId,PostId,UserId"];
  const posts = ["Id,Date,Name,NameEn,Description,DescriptionEn,ToxicityScore"];
  const points = ["Id,Date,Content,ContentEn,Value,ToxicityScore"];
  const userKey = identifiers(),
    activityKey = identifiers(),
    postKey = identifiers(),
    pointKey = identifiers();
  const postIds = new Set<number>(),
    pointIds = new Set<number>();
  for (const user of community.CommunityUsers ?? []) {
    users.push(userKey(user.id));
    const rows = await models.AcActivity.findAll({
      where: {
        user_id: user.id,
        community_id: communityId,
        type: { [Op.in]: eventTypes },
      },
      attributes: ["id", "type", "created_at", "post_id", "point_id"],
      include: [
        { model: models.Post, required: false, attributes: ["id"] },
        { model: models.Point, required: false, attributes: ["id"] },
      ],
      order: [["id", "asc"]],
    });
    for (const row of rows) {
      if (!row.Post && !row.Point) continue;
      if (row.Post) postIds.add(row.Post.id);
      if (row.Point) pointIds.add(row.Point.id);
      activities.push(
        [
          activityKey(row.id),
          row.created_at.toISOString(),
          quote(row.type),
          quote(row.Point ? pointKey(row.Point.id) : "null"),
          quote(row.Post ? postKey(row.Post.id) : "null"),
          quote(userKey(user.id)),
        ].join(","),
      );
    }
  }
  for (const id of postIds) {
    const post = await models.Post.findByPk(id, {
      attributes: [
        "id",
        "name",
        "description",
        "public_data",
        "created_at",
        "data",
      ],
      rejectOnEmpty: true,
    });
    const description = await english("postContent", post);
    const name = await english("postName", post);
    posts.push(
      [
        postKey(id),
        post.created_at.toISOString(),
        quote(post.name),
        quote(name),
        quote(post.description),
        quote(description),
        post.data?.moderation?.toxicityScore ?? "null",
      ].join(","),
    );
  }
  for (const id of pointIds) {
    const point = await models.Point.findByPk(id, {
      attributes: ["id", "created_at", "content", "value", "data"],
      rejectOnEmpty: true,
      include: [
        {
          model: models.PointRevision,
          required: false,
          attributes: ["id", "content"],
        },
      ],
      order: [[models.PointRevision, "created_at", "asc"]],
    });
    const content = await english("pointContent", point);
    points.push(
      [
        pointKey(id),
        point.created_at.toISOString(),
        quote(point.content),
        quote(content),
        point.value,
        point.data?.moderation?.toxicityScore ?? "null",
      ].join(","),
    );
  }
  return { users, posts, points, activities };
}

export async function writeCsv(
  folder: string,
  files: Awaited<ReturnType<typeof communityCsv>>,
) {
  await mkdir(folder, { mode: 0o700 });
  for (const [name, lines] of Object.entries(files)) {
    await writeFile(join(folder, name + ".csv"), lines.join("\n") + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  }
}

if (import.meta.main)
  await runCommand(async (_db, args) => {
    const id = positiveInt(args[0], "community ID");
    const folder = argument(args[1], "new output directory");
    await writeCsv(folder, await communityCsv(id));
  });
