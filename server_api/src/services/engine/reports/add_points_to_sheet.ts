import type ExcelJS from "exceljs";
import moment from "moment";
import { pointMedia } from "./reportRows.js";
import { sheet } from "./workbook.js";
import type { GroupReport, ExportPoint, ExportPost } from "./groupReport.js";

const date = (value: Date | string) => moment(value).format("DD/MM/YY HH:mm");

export function pointsSheet(book: ExcelJS.Workbook, title: string) {
  return sheet(book, "Points - " + title, [
    { header: "Group Id", key: "groupId", width: 15 },
    { header: "Post Id", key: "postId", width: 15 },
    { header: "Post Name", key: "postName", width: 30 },
    { header: "Status", key: "status", width: 15 },
    { header: "Created", key: "createdAt", width: 15 },
    { header: "User name", key: "userName", width: 30 },
    { header: "Email", key: "email", width: 30 },
    { header: "Value", key: "value", width: 15 },
    { header: "Helpful Count", key: "helpfulCount", width: 15 },
    { header: "Unhelpful Count", key: "unhelpfulCount", width: 15 },
    { header: "Language", key: "pointLocale", width: 15 },
    { header: "Content", key: "pointContentLatest", width: 150 },
    { header: "Media URLs", key: "mediaUrls", width: 15 },
    { header: "Point transcripts", key: "pointTranscript", width: 50 },
  ]);
}

function pointText(point: ExportPoint, adminHeader: string) {
  const comment = point.row.public_data?.admin_comment;
  if (!point.comment) return point.text.trim();
  const by = comment?.createdAt
    ? date(comment.createdAt) + " - " + (comment.userName ?? "") + "\n\n"
    : "";
  return [point.text.trim(), adminHeader + "\n" + by + point.comment].join(
    "\n\n",
  );
}

export function pointSummaries(
  post: ExportPost,
  adminHeader: string,
  positive: boolean,
) {
  return post.points
    .filter(({ row }) => (positive ? row.value > 0 : row.value < 0))
    .map((point) => {
      const { User, created_at } = point.row;
      const by = [date(created_at), User?.name, User?.email]
        .filter(Boolean)
        .join(" - ");
      return by + "\n\n" + pointText(point, adminHeader);
    })
    .join("\n\n");
}

export function addPostPointsToSheet(
  worksheet: ExcelJS.Worksheet,
  post: ExportPost,
  report: GroupReport,
) {
  for (const point of post.points) {
    const { row } = point;
    worksheet.addRow({
      groupId: report.group.id,
      postId: post.row.id,
      postName: post.name,
      status: row.status,
      createdAt: date(row.created_at),
      email: row.User?.email,
      userName: row.User?.name,
      pointLocale: row.language,
      helpfulCount: row.counter_quality_up,
      unhelpfulCount: row.counter_quality_down,
      value:
        row.value === 0
          ? "Comment"
          : row.value > 0
            ? "Point for"
            : "Point against",
      pointContentLatest: pointText(point, report.adminHeader),
      pointTranscript: row.public_data?.transcript?.text,
      mediaUrls: pointMedia(row).join("\n"),
    });
  }
}
