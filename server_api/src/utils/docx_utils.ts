import {
  AlignmentType,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from "docx";
import sharp from "sharp";
import { imageUrl } from "../services/engine/reports/reportRows.js";
import type { GroupReport } from "../services/engine/reports/groupReport.js";
import {
  postParagraphs,
  cleanDocxText,
} from "../services/engine/reports/docxPost.js";
import { downloadImage } from "./downloadImage.js";
import log from "./loggerTs.js";

async function logo(report: GroupReport) {
  const image = report.group.GroupLogoImages?.[0];
  const url = imageUrl(image, 1) || imageUrl(image);
  if (!url) return;
  try {
    const data = await downloadImage(url);
    const png = await sharp(data, { limitInputPixels: 32_000_000 })
      .rotate()
      .resize(864, 486, { fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer({ resolveWithObject: true });
    return new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new ImageRun({
          type: "png",
          data: png.data,
          transformation: {
            width: Math.max(1, Math.round(png.info.width / 2)),
            height: Math.max(1, Math.round(png.info.height / 2)),
          },
        }),
      ],
    });
  } catch {
    log.warn("Group report logo unavailable", { groupId: report.group.id });
  }
}

export async function exportGroupToDocx(report: GroupReport) {
  const { group, posts, title, objectives, translateLanguage } = report;
  const children: Paragraph[] = [];
  const titleText = "Export for Group Id: " + group.id;
  const cover = await logo(report);
  if (cover) children.push(cover);
  children.push(
    new Paragraph({ text: titleText, style: "Subtitle" }),
    new Paragraph({ text: cleanDocxText(title), heading: HeadingLevel.TITLE }),
    new Paragraph(cleanDocxText(objectives)),
  );
  const ratings = group.configuration?.customRatings;
  if (ratings?.length)
    children.push(
      new Paragraph({
        text: "Ratings options",
        heading: HeadingLevel.HEADING_2,
      }),
      new Paragraph(ratings.map((r) => cleanDocxText(r.name)).join(", ")),
    );
  if (translateLanguage)
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text:
              "Automatically machine translated to locale: " +
              cleanDocxText(translateLanguage.toUpperCase()),
            italics: true,
          }),
        ],
      }),
    );
  let current = "";
  for (const post of posts) {
    if (post.category !== current) {
      children.push(
        new Paragraph({
          text: cleanDocxText(post.category) || "Posts without a category",
          heading: HeadingLevel.HEADING_1,
          pageBreakBefore: true,
          alignment: AlignmentType.CENTER,
        }),
      );
      current = post.category;
    }
    children.push(...postParagraphs(report, post));
  }
  const doc = new Document({
    creator: "Your Priorities Export",
    title: titleText,
    description: "Group export from Your Priorities",
    styles: {
      default: {
        document: {
          run: { font: "Calibri", size: 22 },
          paragraph: { spacing: { after: 100, line: 276 } },
        },
        heading1: {
          run: { size: 35, bold: true, color: "172B44" },
          paragraph: { spacing: { after: 250, before: 100 } },
        },
        heading2: {
          run: { size: 26, bold: true, color: "205668" },
          paragraph: { spacing: { before: 200, after: 140 } },
        },
      },
    },
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}
