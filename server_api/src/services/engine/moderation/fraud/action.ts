import {
  isActionType,
  isCollection,
  isMethod,
  validateFraudActionRequest,
} from "./FraudRequestValidation.js";
import { targetId } from "../../content/target.js";
import type { FraudJob } from "../../../workers/jobTypes.js";
import type { Action } from "./types.js";

export function actionFor(job: FraudJob): Action {
  const { type, collectionType, selectedMethod } = job;
  if (
    !isActionType(type) ||
    !collectionType ||
    !isCollection(collectionType) ||
    !selectedMethod ||
    !isMethod(collectionType, selectedMethod)
  )
    throw new Error("Invalid fraud action");
  return {
    type,
    collectionType,
    selectedMethod,
    userId: targetId(job.userId, "userId"),
    communityId: targetId(job.communityId, "communityId"),
    jobId: targetId(job.jobId, "jobId"),
  };
}

export function validateMetadata(job: Action, metadata?: object | null) {
  if (
    !metadata ||
    !("communityId" in metadata) ||
    !("userId" in metadata) ||
    Number(metadata.communityId) !== job.communityId ||
    Number(metadata.userId) !== job.userId
  )
    throw new Error("Incorrect fraud job owner");
  // Jobs queued before this port only carry the owner, community and ID list.
  if (
    ("type" in metadata && metadata.type !== job.type) ||
    ("collectionType" in metadata &&
      metadata.collectionType !== job.collectionType) ||
    ("selectedMethod" in metadata &&
      metadata.selectedMethod !== job.selectedMethod)
  )
    throw new Error("Fraud action differs from the requested selection");
  const validation = validateFraudActionRequest({
    ...job,
    idsToDelete: "idsToDelete" in metadata ? metadata.idsToDelete : undefined,
  });
  if (validation.error) throw new Error(validation.error);
  return validation.idsToDelete;
}
