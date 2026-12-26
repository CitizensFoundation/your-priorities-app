import moment from "moment";
import { targetId } from "../content/target.js";
import { reportGroup, postRatings } from "./reportRows.js";
import {
  groupReport,
  type GroupReport,
  type ExportPost,
} from "./groupReport.js";
import { answers } from "./answers.js";
import { postColumns } from "./postColumns.js";
import { registrationAnswers } from "./registration.js";
import {
  addPostPointsToSheet,
  pointsSheet,
  pointSummaries,
} from "./add_points_to_sheet.js";
import { reportName, sheet, spreadsheet, workbook } from "./workbook.js";
import type { ReportBuilder } from "./commonUtils.js";

function postRow(
  post: ExportPost,
  report: GroupReport,
  { questions, registration }: ReturnType<typeof postColumns>,
) {
  const { row } = post;
  const { group, adminHeader } = report;
  const data = answers(
    questions,
    row,
    post.description,
    group.configuration?.exportSubCodesForRadiosAndCheckboxes,
  );
  const ratings = postRatings(group, row);
  const contact = row.data?.contact;
  return {
    postName: post.name,
    postId: row.id,
    status: row.status,
    createdAt: moment(row.created_at).format("DD/MM/YY HH:mm"),
    email: row.User?.email,
    userName: row.User?.name,
    url: post.url,
    postLocale: row.language,
    images: post.images,
    upVotes: row.counter_endorsements_up,
    downVotes: row.counter_endorsements_down,
    pointsCount: row.counter_points,
    mediaUrls: post.media,
    category: post.category,
    postTranscript: row.public_data?.transcript?.text,
    contactName: contact?.name,
    contactEmail: contact?.email,
    contactTelephone: contact?.telephone,
    contactAddress: contact?.address,
    attachmentUrl: row.data?.attachment?.url,
    attachmentFilename: row.data?.attachment?.filename,
    latitude: row.location?.latitude,
    longitude: row.location?.longitude,
    pointsFor: pointSummaries(post, adminHeader, true),
    pointsAgainst: pointSummaries(post, adminHeader, false),
    ...Object.fromEntries(questions.map((q, i) => [q.key, data[i]])),
    ...Object.fromEntries(
      ratings.flatMap(({ count, average }, i) => [
        ["ratingCount" + i, count],
        ["ratingAverage" + i, average],
      ]),
    ),
    ...registrationAnswers(registration, row.User),
  };
}

export const createXlsReport: ReportBuilder = async (job) => {
  const group = await reportGroup(targetId(job.groupId, "groupId"));
  const report = await groupReport(group, {
    jobId: job.jobId,
    translateLanguage: job.translateLanguage,
    registration: true,
  });
  const book = workbook();
  const headers = postColumns(report);
  const posts = sheet(book, "Posts - " + report.title, headers.columns);
  const points = pointsSheet(book, report.title);
  for (const post of report.posts) {
    posts.addRow(postRow(post, report, headers));
    addPostPointsToSheet(points, post, report);
  }
  const filename = reportName(
    `Ideas_and_Points_Group_Export_${group.community_id}_${group.id}`,
    group.name,
    job.jobId,
    "xlsx",
  );
  return spreadsheet(book, filename, "xls");
};
