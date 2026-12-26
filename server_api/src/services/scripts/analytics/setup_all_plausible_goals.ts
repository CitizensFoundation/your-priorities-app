import { addAllPlausibleGoals } from "../../engine/analytics/plausible/manager.js";
import { CommandError, runLocal } from "../../../scripts/command.js";

export async function setupPlausibleGoals() {
  if (
    !process.env.PLAUSIBLE_API_KEY ||
    !process.env.PLAUSIBLE_SITE_NAME ||
    !process.env.PLAUSIBLE_BASE_URL
  ) {
    throw new CommandError(
      "Set PLAUSIBLE_API_KEY, PLAUSIBLE_SITE_NAME and PLAUSIBLE_BASE_URL",
    );
  }
  await addAllPlausibleGoals();
  return "Plausible goals configured";
}

if (import.meta.main) await runLocal(setupPlausibleGoals);
