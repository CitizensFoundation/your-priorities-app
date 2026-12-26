import type { Database } from "../models/types.js";
import { type Args, CommandError, positiveInt, runCommand } from "./command.js";

export async function setEarlQuestionIdOnGroup(
  db: Database,
  [question, group]: Args,
) {
  const questionId = positiveInt(question, "question ID");
  const id = positiveInt(group, "group ID");
  await db.sequelize.transaction(async (transaction) => {
    const target = await db.Group.findByPk(id, {
      attributes: ["id", "configuration"],
      transaction,
      lock: true,
    });
    const aoi = target?.configuration?.allOurIdeas;
    if (!target || !aoi?.earl)
      throw new CommandError("Group has no All Our Ideas configuration");
    const earl = { ...aoi.earl, question_id: questionId };
    if (earl.question) earl.question = { ...earl.question, id: questionId };
    await target.update(
      {
        configuration: {
          ...target.configuration,
          allOurIdeas: { ...aoi, earl },
        },
      },
      { transaction },
    );
  });
}
if (import.meta.main) await runCommand(setEarlQuestionIdOnGroup);
