import type { Database } from "../models/types.js";
import { type Args, positiveInt, CommandError, runCommand } from "./command.js";
import { generate } from "random-words";
export async function loadTestCreateDummyContentForGroup(
  db: Database,
  [value, total = "5001"]: Args,
) {
  const group_id = positiveInt(value, "group ID");
  const count = positiveInt(total, "post count");
  return db.sequelize.transaction(async (transaction) => {
    if (
      !(await db.Group.findByPk(group_id, { attributes: ["id"], transaction }))
    )
      throw new CommandError("Group not found");
    for (let i = 0; i < count; i += 100) {
      const posts = Array.from({ length: Math.min(count - i, 100) }, () => ({
        name: generate({ min: 5, max: 11, join: " " }),
        description: generate({ min: 10, max: 110, join: " " }),
        status: "published",
        official_status: 0,
        language: "en",
        group_id,
        content_type: db.Post.CONTENT_IDEA,
        user_agent: "script",
        ip_address: "127.0.0.1",
      }));
      await db.Post.bulkCreate(posts, { transaction, returning: false });
    }
    return count;
  });
}
if (import.meta.main) await runCommand(loadTestCreateDummyContentForGroup);
