import { HeadingLevel, Paragraph, TextRun } from "docx";
import { answerColumns, answers } from "./answers.js";
import { postRatings } from "./reportRows.js";
import type { GroupReport, ExportPost } from "./groupReport.js";

export function cleanDocxText(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}
function heading(text: string) {
  return new Paragraph({
    text: cleanDocxText(text),
    heading: HeadingLevel.HEADING_2,
    keepNext: true,
  });
}
function paragraph(text: string, label = "") {
  const lines = cleanDocxText(text).split(/\r\n?|\n/);
  return new Paragraph({
    children: [
      ...(label
        ? [new TextRun({ text: cleanDocxText(label) + ": ", bold: true })]
        : []),
      ...lines.map(
        (line, index) => new TextRun({ text: line, break: index ? 1 : 0 }),
      ),
    ],
  });
}

export function postParagraphs(report: GroupReport, post: ExportPost) {
  const { row } = post;
  const { group } = report;
  const children = [
    new Paragraph({
      text: cleanDocxText(post.name),
      heading: HeadingLevel.HEADING_1,
      pageBreakBefore: true,
      keepNext: true,
    }),
  ];
  const questions = answerColumns(group);
  const values = answers(questions, row, post.description);
  for (const [i, value] of values.entries()) {
    if (value === "") continue;
    if (questions[i].label) children.push(heading(questions[i].label));
    children.push(paragraph(String(value)));
  }
  function detail(label: string, value?: number | string | null) {
    if (value != null && value !== "")
      children.push(paragraph(String(value), label));
  }
  detail("Original locale", row.language);
  detail("URL", post.url);
  detail("User email", row.User?.email);
  detail("User name", row.User?.name);
  detail("Endorsements up", row.counter_endorsements_up);
  detail("Endorsements down", row.counter_endorsements_down);
  detail("Counter points", row.counter_points);
  detail("Image URLs", post.images);
  for (const rating of postRatings(group, row))
    detail(rating.name, `${rating.count} ratings, average ${rating.average}`);
  detail("Media URLs", post.media);
  detail("Category", post.category);
  if (row.location?.latitude != null && row.location.longitude != null)
    detail("Location", row.location.latitude + "," + row.location.longitude);
  detail("Media transcripts", row.public_data?.transcript?.text);
  const contact = row.data?.contact;
  if (contact)
    detail(
      "Contact data",
      [contact.name, contact.email, contact.telephone]
        .filter(Boolean)
        .join(", "),
    );
  const attachment = row.data?.attachment;
  if (attachment?.url)
    detail(
      "Attachment data",
      [attachment.filename, attachment.url].filter(Boolean).join(", "),
    );

  for (const positive of [true, false]) {
    const points = post.points.filter((p) =>
      positive ? p.row.value > 0 : p.row.value < 0,
    );
    const label = positive ? report.forHeader : report.againstHeader;
    children.push(
      heading(
        points.length
          ? label
          : positive
            ? "No points for"
            : "No points against",
      ),
    );
    for (const point of points) {
      children.push(paragraph(point.text));
      if (point.comment)
        children.push(paragraph(point.comment, report.adminHeader));
    }
  }
  return children;
}
