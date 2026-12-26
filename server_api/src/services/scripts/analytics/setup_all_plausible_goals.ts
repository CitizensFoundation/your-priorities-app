import { addAllPlausibleGoals } from "../../engine/analytics/plausible/manager.js";
import log from "../../../utils/loggerTs.js";

if (import.meta.main) {
  if (
    !process.env.PLAUSIBLE_API_KEY ||
    !process.env.PLAUSIBLE_SITE_NAME ||
    !process.env.PLAUSIBLE_BASE_URL
  ) {
    log.error(
      "Set PLAUSIBLE_API_KEY, PLAUSIBLE_SITE_NAME and PLAUSIBLE_BASE_URL",
    );
    process.exitCode = 1;
  } else {
    try {
      await addAllPlausibleGoals();
      log.info("Plausible goals configured");
    } catch {
      log.error("Could not configure Plausible goals");
      process.exitCode = 1;
    }
  }
}
