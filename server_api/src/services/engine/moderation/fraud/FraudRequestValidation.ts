import type { Collection, Method } from "./types.js";
import type { FraudJob } from "../../../workers/jobTypes.js";

type Validation = { error?: string; idsToDelete: number[] };
export const isActionType = (
  type: string,
): type is Exclude<FraudJob["type"], "delete-job"> =>
  validActionTypes.has(type);

export const MAX_FRAUD_IDS_TO_DELETE = 1000;

const validActionTypes = new Set([
  "get-items",
  "delete-one-item",
  "delete-items",
]);
export const collections: Collection[] = [
  "endorsements",
  "ratings",
  "pointQualities",
  "points",
  "posts",
];
export const isCollection = (value: string): value is Collection =>
  collections.some((c) => c === value);
const commonMethods: Method[] = [
  "byIpFingerprint",
  "byMissingBrowserFingerprint",
  "byIpAddress",
];
const postMethods: Method[] = [
  ...commonMethods,
  "byIpFingerprintPostId",
  "byIpUserAgentPostId",
];
const pointMethods: Method[] = [
  ...commonMethods,
  "byIpFingerprintPointId",
  "byIpUserAgentPointId",
];

const normalizeIdValue = (value: unknown) => {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  } else if (typeof value === "string") {
    const trimmedValue = value.trim();
    if (!/^[1-9]\d*$/.test(trimmedValue)) {
      return null;
    }

    const parsedValue = Number(trimmedValue);
    return Number.isSafeInteger(parsedValue) ? parsedValue : null;
  } else {
    return null;
  }
};

export const validateIdsToDelete = (idsToDelete: unknown): Validation => {
  if (idsToDelete === undefined || idsToDelete === null) {
    return { idsToDelete: [] };
  }

  if (!Array.isArray(idsToDelete)) {
    return {
      error: "invalid_ids_to_delete",
      idsToDelete: [],
    };
  }

  if (idsToDelete.length > MAX_FRAUD_IDS_TO_DELETE) {
    return {
      error: "too_many_ids_to_delete",
      idsToDelete: [],
    };
  }

  const seenIds = new Set<number>();
  const normalizedIds = [];

  for (let i = 0; i < idsToDelete.length; i++) {
    const normalizedId = normalizeIdValue(idsToDelete[i]);

    if (!normalizedId) {
      return {
        error: "invalid_ids_to_delete",
        idsToDelete: [],
      };
    }

    if (!seenIds.has(normalizedId)) {
      seenIds.add(normalizedId);
      normalizedIds.push(normalizedId);
    }
  }

  return { idsToDelete: normalizedIds };
};

export const normalizeIdsToDelete = (idsToDelete: unknown) => {
  return validateIdsToDelete(idsToDelete).idsToDelete;
};

export const methodsFor = (collectionType: Collection) => {
  if (collectionType === "pointQualities") {
    return pointMethods;
  } else if (collectionType === "posts") {
    return commonMethods;
  } else {
    return postMethods;
  }
};

export const isMethod = (
  collection: Collection,
  method: string,
): method is Method => methodsFor(collection).some((value) => value === method);

export const validateFraudActionRequest = ({
  type,
  selectedMethod,
  collectionType,
  idsToDelete,
}: {
  type: string;
  selectedMethod: string;
  collectionType: string;
  idsToDelete?: unknown;
}): Validation => {
  if (!isActionType(type)) {
    return {
      error: "invalid_fraud_action_type",
      idsToDelete: [],
    };
  }

  if (!isCollection(collectionType)) {
    return {
      error: "invalid_fraud_collection_type",
      idsToDelete: [],
    };
  }

  if (!isMethod(collectionType, selectedMethod)) {
    return {
      error: "invalid_fraud_detection_method",
      idsToDelete: [],
    };
  }

  const idsValidation = validateIdsToDelete(idsToDelete);
  const normalizedIdsToDelete = idsValidation.idsToDelete;

  if (idsValidation.error) {
    return idsValidation;
  }

  if (
    (type === "delete-one-item" || type === "delete-items") &&
    normalizedIdsToDelete.length === 0
  ) {
    return {
      error: "delete_requires_ids",
      idsToDelete: normalizedIdsToDelete,
    };
  }

  if (type === "delete-one-item" && normalizedIdsToDelete.length !== 1) {
    return {
      error: "single_delete_requires_one_id",
      idsToDelete: normalizedIdsToDelete,
    };
  }

  if (
    selectedMethod === "byMissingBrowserFingerprint" &&
    (type === "delete-items" || normalizedIdsToDelete.length > 1)
  ) {
    return {
      error: "bulk_delete_missing_fingerprint_disabled",
      idsToDelete: normalizedIdsToDelete,
    };
  }

  return {
    idsToDelete: normalizedIdsToDelete,
  };
};
