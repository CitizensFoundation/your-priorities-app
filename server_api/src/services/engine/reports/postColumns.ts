import type ExcelJS from "exceljs";
import { answerColumns } from "./answers.js";
import { registrationColumns } from "./registration.js";
import type { GroupReport } from "./groupReport.js";

export function postColumns({ group, forHeader, againstHeader }: GroupReport) {
  const config = group.configuration ?? {};
  const questions = answerColumns(group);
  const registration = registrationColumns(config.registrationQuestionsJson);
  const columns: Partial<ExcelJS.Column>[] = [];
  function add(header: string, key: string, width: number, text = false) {
    columns.push({
      header,
      key,
      width,
      ...(text && {
        style: { numFmt: "@", alignment: { wrapText: true, vertical: "top" } },
      }),
    });
  }
  add("Created", "createdAt", 15);
  add("Status", "status", 15);
  add("Post Id", "postId", 15);
  add("User name", "userName", 30);
  add("Email", "email", 30);
  if (config.moreContactInformation) {
    add("Contact Name", "contactName", 30);
    add("Contact Email", "contactEmail", 30);
    add("Contact telephone", "contactTelephone", 20);
  }
  if (config.moreContactInformationAddress)
    add("Contact Address", "contactAddress", 50);
  if (config.attachmentsEnabled) {
    add("Attachment URL", "attachmentUrl", 30);
    add("Attachment filename", "attachmentFilename", 30);
  }
  add("Post name", "postName", 45, true);
  for (const { key, header } of questions) add(header, key, 45, true);
  add("Locale", "postLocale", 10);
  if (!config.locationHidden) {
    add("Latitude", "latitude", 15);
    add("Longitude", "longitude", 15);
  }
  add("URL", "url", 20);
  add("Category", "category", 15);
  add("Up Votes", "upVotes", 15);
  add("Down Votes", "downVotes", 15);
  for (const [index, rating] of (config.customRatings ?? []).entries()) {
    add(rating.name + " count", "ratingCount" + index, 20);
    add(rating.name + " average", "ratingAverage" + index, 10);
  }
  add("Points Count", "pointsCount", 15);
  add(forHeader, "pointsFor", 55, true);
  add(againstHeader, "pointsAgainst", 55, true);
  add("Images", "images", 20);
  add("Media URLs", "mediaUrls", 15);
  add("Post transcript", "postTranscript", 15);
  columns.push(...registration);
  return { columns, questions, registration };
}
