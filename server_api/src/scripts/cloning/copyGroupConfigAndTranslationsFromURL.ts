import type { Database } from "../../models/types.js";
import { type Args, CommandError, runReport } from "../command.js";
import { applyRows, managedGroup } from "./admin.js";
import { linkTo } from "../csvInput.js";
export async function copyGroupConfigAndTranslationsFromURL(
  db: Database,
  [actor, mode, source, base]: Args,
) {
  const questions =
    mode === "onlyRegistrationQuestions" ||
    mode === "onlyRegistrationQuestionsAndOneTimeLogin";
  if (!questions && mode !== "configurationObject" && mode !== "everything")
    throw new CommandError("Unknown group configuration mode");
  const { copyConfigurationTranslations } =
    await import("../../services/utils/translation_cloning.js");
  return applyRows(db, actor, source, 2, async (scope, [from, to]) => {
    const original = await managedGroup(scope, from);
    const target = await managedGroup(scope, to);
    const { transaction } = scope;
    if (questions) {
      const {
        registrationQuestionsJson,
        registrationQuestions,
        allowOneTimeLoginWithName,
      } = original.configuration ?? {};
      await target.update(
        {
          configuration: {
            ...target.configuration,
            registrationQuestionsJson,
            registrationQuestions,
            ...(mode === "onlyRegistrationQuestionsAndOneTimeLogin" && {
              allowOneTimeLoginWithName,
            }),
          },
        },
        { transaction },
      );
    } else if (mode === "configurationObject") {
      await target.update(
        { configuration: original.configuration },
        { transaction },
      );
    }
    // In the original CLI "everything" refers to both types of cached questions.
    if (questions || mode === "everything")
      await copyConfigurationTranslations(
        original.id,
        target.id,
        transaction,
        mode === "everything",
      );
    return linkTo(base, "group", target.id);
  });
}
if (import.meta.main) await runReport(copyGroupConfigAndTranslationsFromURL);
