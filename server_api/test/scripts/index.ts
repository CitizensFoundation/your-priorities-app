import { checkToolsCommands } from "./tools.js";
import { checkVotingCommands } from "./voting.js";
import { checkContentCommands } from "./content.js";
import { checkCsvCommands } from "./csv.js";
import { checkProcessCommands } from "./process.js";
import { checkUtilitiesCommands } from "./utilities.js";
import { checkLinkedCommands } from "./linked.js";
import { checkTranslationCommands } from "./translation.js";
import { checkMoveCommands } from "./move.js";
import { checkBatchCommands } from "./batch.js";
import { checkReportsCommands } from "./reports.js";
import { checkRecountCommands } from "./recount.js";
import { checkCopyCommands } from "./copy.js";
import { checkSettingsCommands } from "./settings.js";
import { checkBulkCommands } from "./bulk.js";
import { checkCleanupCommands } from "./cleanup.js";
import type { WorkerFixture } from "../workers/index.js";
import { checkAccessCommands } from "./access.js";

export async function checkCommands(fixture: WorkerFixture) {
  await checkAccessCommands(fixture);
  await checkCleanupCommands(fixture);
  await checkBulkCommands(fixture);
  await checkSettingsCommands(fixture);
  await checkCopyCommands(fixture);
  await checkRecountCommands(fixture);
  await checkReportsCommands(fixture);
  await checkBatchCommands(fixture);
  await checkMoveCommands(fixture);
  await checkTranslationCommands(fixture);
  await checkLinkedCommands(fixture);
  await checkUtilitiesCommands(fixture);
  await checkProcessCommands(fixture);
  await checkCsvCommands(fixture);
  await checkContentCommands(fixture);
  await checkVotingCommands(fixture);
  await checkToolsCommands(fixture);
}
