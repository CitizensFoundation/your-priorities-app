import { Op } from "sequelize";
import { runCommand } from "../../../scripts/command.js";
import { eventsEnabled, sendActions } from "./client.js";

interface EventRecord {
  user_id: number | null;
  created_at: Date;
  user_agent: string;
  ip_address: string;
}

async function sendBatches<T extends EventRecord>(
  rows: T[],
  action: string,
  postFor: (row: T) => number | undefined,
) {
  for (let i = 0; i < rows.length; i += 1000) {
    const posts = rows.slice(i, i + 1000).flatMap((row) => {
      const postId = postFor(row);
      if (!postId) return [];
      return [
        {
          postId,
          userId: row.user_id,
          date: row.created_at.toISOString(),
          user_agent: row.user_agent,
          ip_address: row.ip_address,
          action,
          esId: [postId, row.user_id, action].join("-"),
        },
      ];
    });
    if (posts.length) await sendActions("addManyPostActions", { posts });
  }
}

export async function importAll() {
  if (!eventsEnabled()) return;
  const { default: models } = await import("../../../models/index.cjs");
  const base = [
    "id",
    "user_id",
    "created_at",
    "ip_address",
    "user_agent",
  ] as const;
  const attributes = [...base, "value"] as const;
  const post = {
    model: models.Post,
    attributes: ["id"] as const,
    required: true,
  };
  await sendBatches(
    await models.Post.findAll({ attributes: base }),
    "new-post",
    (row) => row.id,
  );
  for (const positive of [true, false]) {
    const where = { value: positive ? { [Op.gt]: 0 } : { [Op.lt]: 0 } };
    const rows = await models.Endorsement.findAll({
      where,
      attributes,
      include: [post],
    });
    await sendBatches(
      rows,
      positive ? "endorse" : "oppose",
      (row) => row.Post?.id,
    );
  }
  for (const comment of [false, true]) {
    const rows = await models.Point.findAll({
      attributes,
      where: { value: comment ? 0 : { [Op.ne]: 0 } },
      include: [post],
    });
    await sendBatches(
      rows,
      comment ? "new-point-comment" : "new-point",
      (row) => row.Post?.id,
    );
  }
  for (const helpful of [true, false]) {
    const where = { value: helpful ? { [Op.gt]: 0 } : { [Op.lt]: 0 } };
    const rows = await models.PointQuality.findAll({
      where,
      attributes,
      include: [
        {
          model: models.Point,
          attributes: ["id"],
          required: true,
          include: [post],
        },
      ],
    });
    await sendBatches(
      rows,
      helpful ? "point-helpful" : "point-unhelpful",
      (row) => row.Point?.Post?.id,
    );
  }
}

if (import.meta.main) {
  if (eventsEnabled()) await runCommand(importAll);
}
