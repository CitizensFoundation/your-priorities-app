import JSZip from "jszip";
import type {
  TranslationRequest,
  TranslationSource,
  TranslationDone,
} from "../../src/services/models/translation/types.js";
import assert from "node:assert/strict";
import type ExcelJS from "exceljs";
import type { ReportJob } from "../../src/services/workers/jobTypes.js";
import type { WorkerFixture } from "./index.js";
import { deletionFixture } from "./deletion.js";

interface ReportTest {
  base: string;
  makeJob: (job: Omit<ReportJob, "jobId" | "userId">) => Promise<ReportJob>;
  generate: (job: ReportJob) => Promise<Buffer>;
  spreadsheet: (job: ReportJob) => Promise<ExcelJS.Workbook>;
}

export async function checkGroupReports(
  fixture: WorkerFixture,
  { makeJob, generate, spreadsheet, base }: ReportTest,
) {
  const { ctx, db, user } = fixture;
  const { client, group, post, point, author } = await deletionFixture(
    fixture,
    "group-report",
  );
  const radioButtons = [{ text: "Region A", subCode: "A" }];
  await group.update({
    configuration: {
      structuredQuestionsJson: [
        { uniqueId: "radio", text: "Which?", type: "radios", radioButtons },
        { uniqueId: "zero", text: "Estimate", type: "numberField" },
        { uniqueId: "check", text: "Confirmed", type: "checkbox" },
      ],
      exportSubCodesForRadiosAndCheckboxes: true,
      customRatings: [
        {
          id: 1,
          name: "Impact",
          numberOf: 5,
          emoji: "ok",
          averageRating: 0,
          count: 0,
        },
      ],
      registrationQuestionsJson: [{ type: "textField", text: "Region" }],
      moreContactInformation: true,
      attachmentsEnabled: true,
      customAdminCommentsTitle: "Moderator",
    },
  });
  const category = await db.Category.create({
    group_id: group.id,
    name: "Transport",
    description: "test",
  });
  await author.update({
    private_profile_data: { registration_answers: [{ Region: "South" }] },
  });
  await post.update({
    name: 'Post "1", Here',
    category_id: category.id,
    location: { latitude: 0, longitude: -55 },
    data: {
      contact: { name: "Alex" },
      attachment: { url: "https://file.invalid/1", filename: "file.pdf" },
    },
    public_data: {
      structuredAnswersJson: [
        { uniqueId: "zero", value: 0 },
        { uniqueId: "radio", value: "Region A" },
        { uniqueId: "check", value: false },
      ],
      ratings: { 0: { count: 3, averageRating: 0, sum: 0 } },
    },
  });
  const postFields = {
    ...client,
    group_id: group.id,
    content_type: 0,
    user_id: author.id,
    status: "published",
    description: "Fallback",
  };
  await db.Post.create({ ...postFields, name: "Secret title", deleted: true });
  await db.Post.create({
    ...postFields,
    name: "Uncategorized",
    counter_endorsements_up: 100,
  });
  const common = { ...client, status: "published", user_id: user.id };
  for (const content of ["First point draft", "Latest point text"])
    await db.PointRevision.create({
      ...common,
      point_id: point.id,
      content,
      value: 1,
    });
  await point.update({
    public_data: {
      admin_comment: {
        text: "Official response",
        createdAt: new Date(),
        userName: "Moderator",
      },
    },
  });
  await db.Point.create({
    ...common,
    post_id: post.id,
    group_id: group.id,
    content: "No revisions",
    value: -1,
  });

  await ctx.test(
    "group workbook separates points, sorts categories and includes the latest revisions with admin comments",
    async () => {
      const book = await spreadsheet(
        await makeJob({
          type: "start-xls-report-generation",
          groupId: group.id,
          exportType: "xls",
        }),
      );
      const [posts, points] = book.worksheets;
      assert.equal(posts.rowCount, 3);
      assert.equal(points.rowCount, 3);
      const read = (header: string, row = 2) => {
        const values = posts.getRow(1).values as string[];
        assert.ok(values.includes(header), "Missing column " + header);
        return posts.getCell(row, values.indexOf(header)).value;
      };
      assert.equal(read("Post name"), post.name);
      assert.equal(read("Post name", 3), "Uncategorized");
      assert.equal(read("Category"), "Transport");
      assert.equal(read("Region"), "South");
      assert.equal(read("radio-Which?"), "A");
      assert.equal(read("zero-Estimate"), 0);
      assert.equal(read("check-Confirmed"), false);
      assert.equal(read("Impact count"), 3);
      assert.equal(read("Impact average"), 0);
      assert.equal(read("Latitude"), 0);
      assert.equal(read("Contact Name"), "Alex");
      assert.equal(read("Attachment filename"), "file.pdf");
      assert.match(String(read("Points For")), /Latest point text/);
      assert.doesNotMatch(String(read("Points For")), /First point draft/);
      assert.match(String(read("Points Against")), /No revisions/);
      const content = [
        points.getCell("L2").value,
        points.getCell("L3").value,
      ].join("\n");
      assert.match(content, /Official response/);
      assert.match(content, /Latest point text/);
      assert.match(content, /No revisions/);
    },
  );

  await ctx.test(
    "queued Word report embeds the logo, falls back on missing translations and contains each category",
    async (t) => {
      const logo = await db.Image.create({
        ...client,
        formats: JSON.stringify([base + "/logo.png"]),
      });
      await group.addGroupLogoImage(logo);
      t.mock.method(
        db.AcTranslationCache,
        "getTranslation",
        async (
          req: TranslationRequest,
          _row: TranslationSource,
          done: TranslationDone,
        ) => {
          const values = new Map([
            ["groupName", "Test title"],
            ["pointContent", "Translated reply"],
            ["pointAdminCommentContent", "Translated response"],
          ]);
          const content = values.get(String(req.query.textType));
          if (content) done(null, { content });
          else done(new Error("no translation available"));
        },
      );
      const job = await makeJob({
        type: "start-docx-report-generation",
        groupId: group.id,
        exportType: "docx",
        translateLanguage: "fr",
      });
      const file = await JSZip.loadAsync(await generate(job));
      const text = await file.file("word/document.xml")!.async("string");
      for (const expected of [
        "Test title",
        "Translated reply",
        "Translated response",
        "Transport",
        "Posts without a category",
        "Region A",
        "No revisions",
        "Fallback",
        "0,-55",
      ]) {
        assert.ok(text.includes(expected), "Missing " + expected);
      }
      assert.doesNotMatch(text, /Secret title|First point draft/);
      assert.equal(file.file(/^word\/media\/.*\.png$/).length, 1);
    },
  );
}
