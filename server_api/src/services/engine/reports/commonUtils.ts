import { Upload } from "@aws-sdk/lib-storage";
import { Op } from "sequelize";
import models from "../../../models/index.cjs";
import type { ReportJob } from "../../workers/jobTypes.js";
import {
  createS3ClientForBucket,
  getPresignedGetObjectUrl,
} from "../../../utils/awsS3Client.js";
import log from "../../../utils/loggerTs.js";

export interface ReportFile {
  filename: string;
  folder: string;
  data: Buffer;
}
export type ReportBuilder = (job: ReportJob) => Promise<ReportFile>;

const errorTokens: Record<ReportJob["type"], string> = {
  "start-aoi-xls-report-generation": "Error exporting choice votes",
  "start-fraud-audit-report-generation": "errorFraudAuditReportGeneration",
  "start-docx-report-generation": "errorDocxReportGeneration",
  "start-xls-report-generation": "errorXlsReportGeneration",
  "start-xls-users-community-report-generation":
    "errorXlsCommunityUsersReportGeneration",
};

export async function progress(jobId: number, percent: number) {
  const value = Math.max(5, Math.min(99, Math.round(percent)));
  await models.AcBackgroundJob.update(
    { progress: value },
    {
      where: { id: jobId, progress: { [Op.lt]: value }, error: null },
    },
  );
}

async function upload(job: ReportJob, file: ReportFile) {
  const Bucket = process.env.S3_REPORTS_BUCKET;
  if (!Bucket) throw new Error("Missing reports bucket");
  if (!/^[a-zA-Z0-9_-]+$/.test(file.folder) || /[\\/]/.test(file.filename))
    throw new Error("Invalid report path");
  const Key = `/${file.folder}/${job.userId}/${file.filename}`;
  const client = await createS3ClientForBucket(Bucket, {
    region: process.env.S3_REGION,
  });
  try {
    const task = new Upload({
      client,
      params: {
        Bucket,
        Key,
        Body: file.data,
        ContentType: file.filename.endsWith(".docx")
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
    let last = 80;
    task.on("httpUploadProgress", ({ loaded, total }) => {
      if (!total || !loaded) return;
      const percent = Math.round(80 + (18 * loaded) / total);
      if (percent > last) {
        last = percent;
        void progress(job.jobId, percent).catch(() =>
          log.warn("Could not update report progress", { jobId: job.jobId }),
        );
      }
    });
    await task.done();
    return await getPresignedGetObjectUrl(client, {
      Bucket,
      Key,
      Expires: 3600,
    });
  } finally {
    client.destroy();
  }
}

export async function createReport(job: ReportJob, build: ReportBuilder) {
  const record = await models.AcBackgroundJob.findByPk(job.jobId, {
    attributes: ["id", "internal_data", "progress"],
    rejectOnEmpty: true,
  });
  const meta = record.internal_data;
  if (
    !meta ||
    !("userId" in meta) ||
    Number(meta.userId) !== Number(job.userId) ||
    !("reportType" in meta) ||
    meta.reportType !== job.type ||
    (job.groupId != null &&
      (!("groupId" in meta) || Number(meta.groupId) !== Number(job.groupId))) ||
    (job.communityId != null &&
      (!("communityId" in meta) ||
        Number(meta.communityId) !== Number(job.communityId))) ||
    (job.questionId != null &&
      (!("questionId" in meta) ||
        Number(meta.questionId) !== Number(job.questionId)))
  )
    throw new Error("Incorrect report owner or scope");
  if (record.progress === 100) return;
  try {
    await record.update({ progress: 5, error: null });
    const file = await build(job);
    await progress(job.jobId, 80);
    const reportUrl = await upload(job, file);
    // Pollers must never see 100% without a usable signed URL.
    await record.update({ progress: 100, data: { reportUrl }, error: null });
  } catch (error) {
    await record.update({ progress: 0, error: errorTokens[job.type] });
    throw error;
  }
}
