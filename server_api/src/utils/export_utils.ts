import type { Group, Point } from "../models/instances.js";
import { csvRow } from "../services/engine/reports/csv.js";
import { answers, answerColumns } from "../services/engine/reports/answers.js";
import {
  reportRows,
  postLinks,
  latestText,
  postRatings,
} from "../services/engine/reports/reportRows.js";

function pointText(points: Point[] | undefined, positive: boolean) {
  return (points ?? [])
    .filter((point) => (positive ? point.value > 0 : point.value < 0))
    .map(latestText)
    .join("\n\n");
}

export async function getExportFileDataForGroup(
  group: Group,
  hostName: string,
) {
  const questions = answerColumns(group);
  const ratingHeaders = (group.configuration?.customRatings ?? []).flatMap(
    ({ name }) => [name + " count", name + " average"],
  );
  const csv = [
    csvRow([
      "Nr",
      "Post id",
      "email",
      "User Name",
      "Post Name",
      ...questions.map((q) => q.header),
      "Url",
      "Category",
      "Latitude",
      "Longitude",
      "Up Votes",
      "Down Votes",
      "Points Count",
      "Points For",
      "Points Against",
      "Images",
      "Contact Name",
      "Contact Email",
      "Contact telephone",
      "Attachment URL",
      "Attachment filename",
      "Media URLs",
      "Post transcript",
      ...ratingHeaders,
    ]),
  ];
  const rows = await reportRows(group);
  for (const [index, post] of rows.entries()) {
    const { url, images, media } = postLinks(post, hostName);
    const contact = post.data?.contact;
    const ratings = postRatings(group, post).flatMap(({ count, average }) => [
      count,
      average,
    ]);
    csv.push(
      csvRow([
        index + 1,
        post.id,
        post.User?.email,
        post.User?.name,
        post.name,
        ...answers(
          questions,
          post,
          post.description,
          group.configuration?.exportSubCodesForRadiosAndCheckboxes,
        ),
        url,
        post.Category?.name,
        post.location?.latitude,
        post.location?.longitude,
        post.counter_endorsements_up,
        post.counter_endorsements_down,
        post.counter_points,
        pointText(post.Points, true),
        pointText(post.Points, false),
        images,
        contact?.name,
        contact?.email,
        contact?.telephone,
        post.data?.attachment?.url,
        post.data?.attachment?.filename,
        media,
        post.public_data?.transcript?.text,
        ...ratings,
      ]),
    );
  }
  return csv.join("");
}
