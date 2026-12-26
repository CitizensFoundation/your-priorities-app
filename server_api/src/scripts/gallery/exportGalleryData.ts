import type { Database } from "../../models/types.js";
import {
  type Args,
  positiveInt,
  CommandError,
  runCommand,
} from "../command.js";
import { saveCsv } from "../reports/csv.js";
export async function exportGalleryData(db: Database, [value, file]: Args) {
  const group_id = positiveInt(value, "group ID");
  const group = await db.Group.findByPk(group_id, { attributes: ["name"] });
  if (!group) throw new CommandError("Group not found");
  const posts = await db.Post.unscoped().findAll({
    where: { group_id, deleted: false },
    attributes: [
      "name",
      "description",
      "counter_endorsements_up",
      "public_data",
    ],
    include: [{ model: db.User, attributes: [], required: true }],
    order: [
      ["counter_endorsements_up", "desc"],
      ["id", "asc"],
    ],
  });
  return saveCsv(
    file,
    [
      "Atkvæðafjöldi",
      "Nafn listmanns",
      "Heiti verks ísl.",
      "Heiti verks en.",
      "Ártal verks",
    ],
    posts.map((row) => [
      row.counter_endorsements_up,
      row.description,
      row.name,
      "",
      row.public_data?.galleryMetaData?.Upphafsar,
    ]),
    group.name,
  );
}
if (import.meta.main) await runCommand(exportGalleryData);
