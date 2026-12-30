import models from "../../../models/index.cjs";
import type { TranslationSource } from "../../models/translation/types.js";
import { resultOf } from "../../../utils/callback.js";
import {
  type ReportGroup,
  type ReportPost,
  type ReportPoint,
  latestText,
  postLinks,
  reportRows,
} from "./reportRows.js";
import { progress } from "./commonUtils.js";

function translator(targetLanguage?: string) {
  return async (
    model: TranslationSource,
    textType: string,
    fallback?: string | null,
  ) => {
    if (!targetLanguage || !fallback) return fallback ?? "";
    try {
      const translated = await resultOf<{ content: string | null }>((done) => {
        models.AcTranslationCache.getTranslation(
          { query: { textType, targetLanguage } },
          model,
          done,
        ).catch(done);
      });
      return translated?.content || fallback;
    } catch {
      return fallback;
    }
  };
}

export interface ExportPoint {
  row: ReportPoint;
  text: string;
  comment: string;
}
export interface ExportPost extends ReturnType<typeof postLinks> {
  row: ReportPost;
  category: string;
  name: string;
  description: string;
  points: ExportPoint[];
}

export async function groupReport(
  group: ReportGroup,
  options: {
    hostname?: string;
    translateLanguage?: string;
    jobId?: number;
    registration?: boolean;
  } = {},
) {
  const { translateLanguage, hostname, jobId, registration } = options;
  const translate = translator(translateLanguage);
  const config = group.configuration;
  const title = await translate(group, "groupName", group.name);
  const objectives = await translate(group, "groupContent", group.objectives);
  const forHeader =
    (await translate(
      group,
      "alternativePointForHeader",
      config?.alternativePointForHeader,
    )) || "Points For";
  const againstHeader =
    (await translate(
      group,
      "alternativePointAgainstHeader",
      config?.alternativePointAgainstHeader,
    )) || "Points Against";
  const adminHeader =
    (await translate(
      group,
      "customAdminCommentsTitle",
      config?.customAdminCommentsTitle,
    )) || "Admin comment";
  const rows = await reportRows(group, registration);
  const posts: ExportPost[] = [];
  let last = 5;
  for (const row of rows) {
    const points: ExportPoint[] = [];
    for (const point of row.Points ?? []) {
      const text = latestText(point);
      points.push({
        row: point,
        text: point.PointRevisions?.length
          ? await translate(point, "pointContent", text)
          : text,
        comment: await translate(
          point,
          "pointAdminCommentContent",
          point.public_data?.admin_comment?.text,
        ),
      });
    }
    posts.push({
      row,
      points,
      category: row.Category?.name ?? "",
      ...postLinks(row, hostname),
      name: await translate(row, "postName", row.name),
      description: await translate(row, "postContent", row.description),
    });
    const percent = 5 + (55 * posts.length) / rows.length;
    if (jobId && percent - last >= 5) {
      await progress(jobId, percent);
      last = percent;
    }
  }
  const score = (row: ReportPost) =>
    (row.counter_endorsements_up ?? 0) - (row.counter_endorsements_down ?? 0);
  posts.sort((a, b) => {
    if (a.category === b.category) return score(b.row) - score(a.row);
    if (!a.category) return 1;
    if (!b.category) return -1;
    return a.category < b.category ? -1 : 1;
  });
  return {
    group,
    title,
    objectives,
    forHeader,
    againstHeader,
    adminHeader,
    translateLanguage,
    posts,
  };
}
export type GroupReport = Awaited<ReturnType<typeof groupReport>>;
