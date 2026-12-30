import { checkImageGeneration } from "./imageGeneration.js";
import { checkFraud } from "./fraud.js";
import { checkVision } from "./vision.js";
import { checkToxicity } from "./toxicity.js";
import { checkDeletion } from "./deletion.js";
import { checkSubmissionCleanup } from "./submissionCleanup.js";
import { checkRemoval } from "./removal.js";
import { checkConcurrentRemoval } from "./concurrentRemoval.js";
import { checkAnonymization } from "./anonymization.js";
import { checkCounts } from "./counts.js";
import { checkSpeech } from "./speech.js";
import { checkBulkStatus } from "./bulkStatus.js";
import { checkBulkDispatch } from "./bulkDispatch.js";
import { checkActivity } from "./activity.js";
import { checkApprovalDispatch } from "./approvalDispatch.js";
import type { HttpFixture } from "../backendHttp.js";
import { checkDelayed } from "./delayed.js";

export type WorkerFixture = Pick<
  HttpFixture,
  "ctx" | "db" | "user" | "domain" | "community" | "group" | "jobs"
>;

export async function checkWorkers(fixture: WorkerFixture) {
  await checkDelayed(fixture);
  await checkActivity(fixture);
  await checkApprovalDispatch(fixture);
  await checkBulkStatus(fixture);
  await checkBulkDispatch(fixture);
  await checkSpeech(fixture);
  await checkCounts(fixture);
  await checkAnonymization(fixture);
  await checkDeletion(fixture);
  await checkSubmissionCleanup(fixture);
  await checkRemoval(fixture);
  await checkConcurrentRemoval(fixture);
  await checkToxicity(fixture);
  await checkVision(fixture);
  await checkImageGeneration(fixture);
  await checkFraud(fixture);
}
