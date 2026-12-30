import models from "../../../../models/index.cjs";
import { normalizeFingerprintValue } from "../../../../utils/fingerprint_data.js";
import { targetId } from "../../content/target.js";
import {
  sheet,
  reportName,
  workbook,
  spreadsheet,
} from "../../reports/workbook.js";
import { progress, type ReportBuilder } from "../../reports/commonUtils.js";
import { isCollection, validateIdsToDelete } from "./FraudRequestValidation.js";
import { fraudRows } from "./rows.js";
import type { Collection } from "./types.js";

export function validateAuditReportCommunity(
  data: Record<string, unknown> | null,
  communityId: number,
) {
  const job = data?.workPackage;
  if (
    !job ||
    typeof job !== "object" ||
    !("communityId" in job) ||
    String(job.communityId) !== String(communityId)
  ) {
    throw new Error("Fraud audit report does not belong to this community");
  }
  return job;
}

function auditColumns(collection: Collection) {
  let columns = [
    { header: "Type", key: "collectionType", width: 20 },
    { header: "Method", key: "selectedMethod", width: 20 },
    { header: "Delete Evaluation", key: "dateDeleted", width: 27 },
    { header: "Id", key: "id", width: 10 },
    { header: "Date created", key: "date", width: 20 },
    { header: "IP Address", key: "ipAddress", width: 20 },
    { header: "Browser Id", key: "browserId", width: 30 },
    { header: "Fingerprint", key: "browserFingerprint", width: 30 },
    { header: "User Id", key: "userId", width: 15 },
    { header: "Email", key: "email", width: 40 },
  ];

  if (["posts", "pointQualities"].indexOf(collection) === -1) {
    columns = columns.concat([
      { header: "Post Id", key: "postId", width: 20 },
      { header: "Post Name", key: "postName", width: 30 },
    ]);
  }

  if (
    ["endorsements", "pointQualities", "ratings"].indexOf(collection) !== -1
  ) {
    columns = columns.concat([{ header: "Value", key: "value", width: 20 }]);
  }

  if (["pointQualities"].indexOf(collection) !== -1) {
    columns = columns.concat([
      { header: "Point Id", key: "pointId", width: 20 },
    ]);
  }

  columns = columns.concat([
    { header: "User Agent", key: "userAgent", width: 50 },
  ]);
  return columns;
}

export const createFraudAuditReport: ReportBuilder = async (job) => {
  const communityId = targetId(job.communityId, "communityId");
  const id = targetId(job.selectedFraudAuditId, "selectedFraudAuditId");
  const audit = await models.GeneralDataStore.findByPk(id, {
    attributes: ["id", "data"],
    rejectOnEmpty: true,
  });
  const data = audit.data;
  const request = validateAuditReportCommunity(data, communityId);
  const deletion = data?.deleteData;
  if (
    !data ||
    !("collectionType" in request) ||
    typeof request.collectionType !== "string" ||
    !isCollection(request.collectionType) ||
    !deletion ||
    typeof deletion !== "object" ||
    !("idsToDelete" in deletion) ||
    !Array.isArray(deletion.idsToDelete)
  )
    throw new Error("Invalid fraud audit data");
  const { collectionType } = request;
  const { idsToDelete, error } = validateIdsToDelete(deletion.idsToDelete);
  if (error) throw new Error(error);
  const community = await models.Community.findByPk(communityId, {
    attributes: ["id", "name", "configuration", "data"],
    rejectOnEmpty: true,
  });
  if (
    !community.configuration?.enableFraudDetection ||
    !community.data?.fraudDeletionsAuditLogs?.some(
      (log) => Number(log.logId) === id,
    )
  )
    throw new Error("Audit not available for this community");
  const items = await fraudRows(collectionType, communityId, {
    ids: idsToDelete,
    audit: true,
  });
  await progress(job.jobId, 55);
  const book = workbook();
  const admin = typeof data.userName === "string" ? data.userName : "Unknown";
  const page = sheet(
    book,
    `Community Users ${communityId} ${admin}`,
    auditColumns(collectionType),
  );
  for (const item of items)
    page.addRow({
      collectionType,
      selectedMethod:
        "selectedMethod" in request &&
        typeof request.selectedMethod === "string"
          ? request.selectedMethod
          : "",
      dateDeleted: typeof data.date === "string" ? data.date : "",
      id: item.id,
      date: item.created_at,
      userId: item.user_id,
      email: item.User?.email ?? "",
      ipAddress: item.ip_address,
      userAgent: item.user_agent,
      browserId: normalizeFingerprintValue(item.data?.browserId),
      browserFingerprint: normalizeFingerprintValue(
        item.data?.browserFingerprint,
      ),
      postId: item.post_id,
      postName: item.Post?.name ?? "",
      value: item.value,
      pointId: item.point_id,
    });
  const filename = reportName(
    "Community_Users_Export_" + communityId,
    community.name,
    job.jobId,
    "xlsx",
  );
  return spreadsheet(book, filename);
};
