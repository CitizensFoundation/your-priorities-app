import type { Database } from "../../models/types.js";
import { type Args, CommandError, runReport } from "../command.js";
import { applyRows, managedCommunity } from "./admin.js";
import { linkTo } from "../csvInput.js";
export async function copyCommunityConfigAndTranslationsFromURL(
  db: Database,
  [actor, mode, source, base]: Args,
) {
  if (mode !== "onlyThemeColors")
    throw new CommandError("Expected onlyThemeColors");
  return applyRows(db, actor, source, 2, async (scope, [from, to]) => {
    const original = await managedCommunity(scope, from);
    const target = await managedCommunity(scope, to);
    const {
      themeOverrideColorPrimary,
      themeOverrideColorAccent,
      themeOverrideBackgroundColor,
    } = original.configuration ?? {};
    await target.update(
      {
        configuration: {
          ...target.configuration,
          themeOverrideColorPrimary,
          themeOverrideColorAccent,
          themeOverrideBackgroundColor,
        },
      },
      { transaction: scope.transaction },
    );
    return linkTo(base, "community", target.id);
  });
}
if (import.meta.main)
  await runReport(copyCommunityConfigAndTranslationsFromURL);
