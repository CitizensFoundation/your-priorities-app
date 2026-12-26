import type { Database } from "../../models/types.js";
import {
  type Args,
  positiveInt,
  CommandError,
  runCommand,
} from "../command.js";
import { Op } from "sequelize";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createdOrder, saveCsv } from "../reports/csv.js";
export async function export3Ddata(db: Database, [value, output]: Args) {
  const groupId = positiveInt(value, "group ID");
  const posts = await db.Post.findAll({
    where: { group_id: groupId },
    attributes: ["id", "user_id", "data"],
    order: [["id", "asc"]],
    include: [{ model: db.Group, required: true, attributes: [] }],
  });
  const rows: unknown[][] = [];
  for (const post of posts) {
    const tiles = post.data?.publicPrivateData;
    if (!Array.isArray(tiles)) continue;
    for (const item of tiles) {
      const tile: unknown = item;
      if (
        !tile ||
        typeof tile !== "object" ||
        !("rectangleIndex" in tile) ||
        !("landUseType" in tile)
      )
        throw new CommandError("Invalid land use entry on post " + post.id);
      const fields = [
        tile.rectangleIndex,
        groupId,
        post.id,
        post.user_id,
        tile.landUseType,
      ];
      if (!("pointId" in tile) || !tile.pointId) {
        rows.push([...fields, ""]);
        continue;
      }
      const id = positiveInt(String(tile.pointId), "point ID");
      // This used to fetch a fixed production host irrespective of the local DB.
      const points = await db.Point.findAll({
        where: {
          group_id: groupId,
          [Op.or]: [{ id }, { parent_point_id: id }],
        },
        attributes: ["id", "content", "parent_point_id"],
        order: createdOrder,
        include: [
          {
            model: db.PointRevision,
            separate: true,
            attributes: ["id", "content", "point_id"],
            order: createdOrder,
          },
        ],
      });
      const parent = points.find((point) => point.id === id);
      if (!parent) throw new CommandError("Tile point outside selected group");
      for (const point of [
        parent,
        ...points.filter((point) => point.id !== id),
      ]) {
        rows.push([
          ...fields,
          point.PointRevisions?.at(-1)?.content ?? point.content,
        ]);
      }
    }
  }
  return saveCsv(
    output ?? join(tmpdir(), "landUseGameGroup" + groupId + ".csv"),
    ["rectangle", "groupId", "postId", "userId", "landUseType", "comment"],
    rows,
  );
}
if (import.meta.main) await runCommand(export3Ddata);
