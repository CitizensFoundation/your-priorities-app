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
import {
  answerColumns,
  answers,
} from "../../src/services/engine/reports/answers.js";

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
  const passwordFields: YpStructuredQuestionData[] = [
    {
      uniqueId: "shared",
      type: "textField",
      text: "Login code",
      subType: "password",
    },
    {
      uniqueId: "other",
      type: "checkboxes",
      text: "Access codes",
      checkboxes: [{ text: "Code", isSpecify: true, subType: "password" }],
    },
    {
      uniqueId: "pin",
      type: "radios",
      text: "Private PIN",
      radioButtons: [{ text: "PIN", isSpecify: true, subType: "password" }],
    },
  ];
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
      registrationQuestionsJson: [
        { type: "textField", text: "Region" },
        ...passwordFields,
      ],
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
    private_profile_data: {
      registration_answers: [
        { Region: "South" },
        { "Login code": "registration-secret" },
        { "Access codes": "Code:registration-secret" },
        { "Private PIN": "PIN:registration-secret" },
      ],
    },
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
    "JSON questions ignore stale positional answers even when the JSON list is empty",
    () => {
      const row = db.Post.build({
        ...postFields,
        name: "Unanswered",
        public_data: {
          structuredAnswers: "Region A%!#x123%!#xyes",
          structuredAnswersJson: [],
        },
      });
      assert.deepEqual(
        answers(answerColumns(group), row, postFields.description),
        ["Fallback", "", "", ""],
      );
    },
  );
  await ctx.test(
    "empty and password-only JSON forms export just the description",
    () => {
      const password: YpStructuredQuestionData = {
        uniqueId: "secret",
        type: "password",
        text: "Password",
      };
      for (const structuredQuestionsJson of [[], [password], passwordFields]) {
        const columns = answerColumns({
          configuration: {
            structuredQuestionsJson,
            structuredQuestions: JSON.stringify(structuredQuestionsJson),
          },
        });
        assert.deepEqual(columns, [
          { key: "description", header: "Description", label: "" },
        ]);
        assert.deepEqual(answers(columns, post, "Summary"), ["Summary"]);
      }
      const legacy = answerColumns({
        configuration: { structuredQuestions: "First,text,Second,text" },
      });
      assert.deepEqual(
        legacy.map((column) => column.header),
        ["First", "Second"],
      );
    },
  );
  await ctx.test(
    "structured answers accept only strings, booleans and finite numbers",
    () => {
      const columns = answerColumns(group);
      for (const value of [NaN, Infinity, -Infinity]) {
        const row = {
          public_data: { structuredAnswersJson: [{ uniqueId: "zero", value }] },
        };
        assert.deepEqual(answers(columns, row, ""), ["", "", "", ""]);
      }
      const row = {
        public_data: {
          structuredAnswersJson: [
            { uniqueId: "radio", value: "  =1+1  " },
            { uniqueId: "zero", value: -3.5 },
            { uniqueId: "check", value: true },
          ],
        },
      };
      assert.deepEqual(answers(columns, row, ""), ["", "=1+1", -3.5, true]);
    },
  );
  await ctx.test(
    "unindexed survey answers still match repeated IDs in submission order",
    () => {
      const columns = answerColumns({
        configuration: {
          structuredQuestionsJson: [
            { uniqueId: "repeat", text: "Start", type: "numberField" },
            { uniqueId: "middle", text: "Middle", type: "textField" },
            { uniqueId: "repeat", text: "Instructions", type: "textHeader" },
            { uniqueId: "repeat", text: "Finish", type: "checkbox" },
            { uniqueId: "repeat", text: "Extra", type: "textField" },
          ],
        },
      });
      const row = {
        public_data: {
          structuredAnswersJson: [
            { uniqueId: "repeat", value: 0 },
            { uniqueId: "repeat", value: false },
            { uniqueId: "middle", value: "Separate" },
          ],
        },
      };
      assert.deepEqual(answers(columns, row, "Summary"), [
        "Summary",
        0,
        "Separate",
        false,
        "",
      ]);
    },
  );

  await ctx.test(
    "indexed survey answers require a unique match on both ID and full form position",
    () => {
      const columns = answerColumns({
        configuration: {
          structuredQuestionsJson: [
            { uniqueId: "shared", type: "checkbox", text: "Start" },
            { type: "textHeader", text: "Instructions" },
            passwordFields[0],
            { uniqueId: "shared", type: "numberField", text: "Finish" },
            { uniqueId: "single", type: "textField", text: "Unrelated" },
          ],
        },
      });
      const read = (...entries: YpStructuredAnswer[]) =>
        answers(
          columns,
          {
            public_data: {
              structuredAnswersJson: [
                ...entries,
                { uniqueId: "single", value: "Kept" },
              ],
            },
          },
          "",
        );
      const start = { uniqueId: "shared", questionIndex: 0, value: false };
      const finish = { uniqueId: "shared", questionIndex: 3, value: 0 };
      const secret = {
        uniqueId: "shared",
        questionIndex: 2,
        value: "text-secret",
      };
      assert.deepEqual(read(finish), ["", "", 0, "Kept"]);
      assert.deepEqual(read(finish, secret, start), ["", false, 0, "Kept"]);
      assert.deepEqual(
        read(
          secret,
          { ...secret, questionIndex: 1 },
          { ...secret, questionIndex: 4 },
        ),
        ["", "", "", "Kept"],
      );
      assert.deepEqual(read(start, start, finish), ["", "", 0, "Kept"]);
      assert.deepEqual(read(finish, { uniqueId: "shared", value: "unknown" }), [
        "",
        "",
        0,
        "Kept",
      ]);
    },
  );

  // The survey submits both occurrences in form order, even when only one
  // is a password. Exercise both possible orders around the visible field.
  await group.update({
    configuration: {
      ...group.configuration,
      structuredQuestionsJson: [
        ...(group.configuration?.structuredQuestionsJson ?? []),
        passwordFields[0],
        { uniqueId: "shared", type: "textField", text: "Town" },
        { uniqueId: "other", type: "textField", text: "Street" },
        passwordFields[1],
        passwordFields[2],
        { uniqueId: "trip", type: "textField", text: "From" },
        { uniqueId: "trip", type: "textField", text: "Skipped stop" },
        { uniqueId: "trip", type: "textField", text: "To" },
      ],
    },
  });
  await post.update({
    public_data: {
      ...post.public_data,
      structuredAnswersJson: [
        ...(post.public_data?.structuredAnswersJson ?? []),
        { uniqueId: "shared", value: "text-secret" },
        { uniqueId: "shared", value: "Reykjavik" },
        { uniqueId: "other", value: "Main street" },
        { uniqueId: "other", value: "Code:checkbox-secret" },
        { uniqueId: "pin", value: "PIN:radio-secret" },
        { uniqueId: "trip", questionIndex: 8, value: "North stop" },
        { uniqueId: "trip", questionIndex: 10, value: "South stop" },
      ],
    },
  });
  const sensitive = /Login code|Access codes|Private PIN|[a-z]+-secret/;
  await ctx.test(
    "the group CSV keeps visible answers on either side of password fields",
    async () => {
      const { reportGroup } =
        await import("../../src/services/engine/reports/reportRows.js");
      const { getExportFileDataForGroup } =
        await import("../../src/utils/export_utils.js");
      const csv = await getExportFileDataForGroup(
        await reportGroup(group.id),
        "example.invalid",
      );
      assert.doesNotMatch(csv, sensitive);
      assert.match(csv, /shared-Town.*other-Street/);
      assert.match(csv, /Reykjavik.*Main street/);
      assert.match(csv, /North stop.*South stop/);
    },
  );
  await ctx.test(
    "incomplete answers sharing a password ID cannot fill a visible column",
    () => {
      const columns = answerColumns(group);
      for (const length of [1, 3]) {
        const structuredAnswersJson = Array.from({ length }, () => [
          { uniqueId: "shared", value: "text-secret" },
          { uniqueId: "other", value: "Code:checkbox-secret" },
        ]).flat();
        const row = { public_data: { structuredAnswersJson } };
        assert.deepEqual(
          answers(columns, row, ""),
          columns.map(() => ""),
        );
      }
    },
  );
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
      assert.equal(read("radio-Which?", 3) ?? "", "");
      assert.equal(read("zero-Estimate", 3) ?? "", "");
      assert.equal(read("check-Confirmed", 3) ?? "", "");
      assert.equal(read("Description", 3), "Fallback");
      assert.equal(read("Category"), "Transport");
      assert.equal(read("Region"), "South");
      assert.doesNotMatch(JSON.stringify(posts.getSheetValues()), sensitive);
      assert.equal(read("shared-Town"), "Reykjavik");
      assert.equal(read("other-Street"), "Main street");
      assert.equal(read("trip-From"), "North stop");
      assert.equal(read("trip-Skipped stop") ?? "", "");
      assert.equal(read("trip-To"), "South stop");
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
    "stored survey objects cannot turn into Excel formula or hyperlink cells",
    async () => {
      // Load legacy JSON through the database, bypassing the form parser.
      const unsafe = await db.Post.create({
        ...postFields,
        name: "Stored answer objects",
        public_data: JSON.parse(
          JSON.stringify({
            structuredAnswersJson: [
              { uniqueId: "radio", value: { formula: "1+1", result: 2 } },
              {
                uniqueId: "zero",
                value: { hyperlink: "https://example.invalid", text: "link" },
              },
              { uniqueId: "check", value: [1, 2] },
            ],
          }),
        ),
      });
      try {
        const book = await spreadsheet(
          await makeJob({
            type: "start-xls-report-generation",
            groupId: group.id,
            exportType: "xls",
          }),
        );
        const sheet = book.worksheets[0];
        const headers = sheet.getRow(1).values as string[];
        const row = sheet
          .getRows(2, sheet.rowCount - 1)
          ?.find(
            (row) =>
              row.getCell(headers.indexOf("Post name")).value === unsafe.name,
          );
        assert.ok(row);
        for (const header of [
          "radio-Which?",
          "zero-Estimate",
          "check-Confirmed",
        ]) {
          const cell = row.getCell(headers.indexOf(header));
          assert.equal(cell.formula, undefined);
          assert.equal(cell.hyperlink, undefined);
          assert.equal(cell.value ?? "", "");
        }
      } finally {
        await unsafe.destroy();
      }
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
      assert.doesNotMatch(text, sensitive);
      assert.match(text, /Town.*Reykjavik.*Street.*Main street/s);
      assert.match(text, /From.*North stop.*To.*South stop/s);
      assert.doesNotMatch(text, /Skipped stop/);
      assert.equal(text.match(/Which\?/g)?.length, 1);
      assert.equal(file.file(/^word\/media\/.*\.png$/).length, 1);
    },
  );
}
