import { checkGroupReports } from "./groupReports.js";
import { deletionFixture } from "./deletion.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import Excel from "exceljs";
import type { WorkerFixture } from "./index.js";
import type { ReportJob } from "../../src/services/workers/jobTypes.js";
import type { Community } from "../../src/models/instances.js";
import { completed } from "../../src/utils/callback.js";

export async function checkReports(
  fixture: WorkerFixture,
  auditedCommunity: Community,
) {
  const { ctx, db, user, group } = fixture;
  const { default: worker } =
    await import("../../src/services/workers/reports.js");
  const uploads = new Map<string, Buffer>();
  const requests: string[] = [];
  let fail = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      if (fail) {
        res.writeHead(403);
        res.end("<Error><Code>AccessDenied</Code></Error>");
        return;
      }
      uploads.set(url.pathname, Buffer.concat(chunks));
      res.setHeader("ETag", '"sample"');
      res.end();
      return;
    }
    if (url.pathname === "/logo.png") {
      res.setHeader("content-type", "image/png");
      res.end(
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      );
      return;
    }
    requests.push(url.pathname + url.search);
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/questions/52/choices.json") {
      res.end(
        JSON.stringify([
          {
            id: 1,
            wins: 1,
            losses: 0,
            score: 99.7,
            data: JSON.stringify({ content: "First" }),
          },
          {
            id: 2,
            wins: 0,
            losses: 1,
            score: 0.1,
            data: "Second",
            user_created: true,
          },
        ]),
      );
      return;
    }
    const votes = [
      {
        id: 12,
        voter_id: 3,
        question_id: 52,
        choice_id: 1,
        loser_choice_id: 2,
        tracking: { utm_source: "test" },
      },
    ];
    const won = url.pathname.endsWith("/1/show_votes.json");
    res.end(
      JSON.stringify({
        winning_votes: won ? votes : [],
        losing_votes: won ? [] : votes,
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;
  const changes = {
    PAIRWISE_API_HOST: base,
    PAIRWISE_USERNAME: "test",
    PAIRWISE_PASSWORD: "local",
    S3_ENDPOINT: base,
    S3_REPORTS_BUCKET: "unit-reports",
    S3_FORCE_PATH_STYLE: "true",
    S3_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "local-only",
    AWS_SECRET_ACCESS_KEY: "local-only",
  };
  const saved = Object.keys(changes).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, changes);
  const makeJob = async (payload: Omit<ReportJob, "jobId" | "userId">) => {
    const { id: jobId } = await db.AcBackgroundJob.createJobAsync(
      {},
      {
        userId: user.id,
        communityId: payload.communityId,
        groupId: payload.groupId,
        questionId: payload.questionId,
        reportType: payload.type,
      },
    );
    return { ...payload, userId: user.id, jobId };
  };
  const run = (job: ReportJob) =>
    completed((done) => worker.process(job, done));
  const generate = async (job: ReportJob) => {
    await run(job);
    const row = await db.AcBackgroundJob.findByPk(job.jobId, {
      rejectOnEmpty: true,
    });
    assert.equal(row.progress, 100);
    assert.equal(row.error, null);
    const url = new URL((row.data as { reportUrl: string }).reportUrl);
    assert.equal(url.origin, base);
    assert.equal(url.searchParams.get("X-Amz-Expires"), "3600");
    const result = uploads.get(url.pathname);
    assert.ok(result, url.pathname);
    return result;
  };
  const spreadsheet = async (job: ReportJob) => {
    const data = await generate(job);
    const book = new Excel.Workbook();
    await book.xlsx.load(Uint8Array.from(data).buffer);
    return book;
  };

  try {
    await ctx.test(
      "audit exports reopen for every deleted record type, including deleted parents",
      async () => {
        const logs = auditedCommunity.data?.fraudDeletionsAuditLogs;
        assert.equal(logs?.length, 5);
        const expected = [
          "endorsements",
          "ratings",
          "pointQualities",
          "points",
          "posts",
        ];
        for (const [index, log] of logs!.entries()) {
          const job = await makeJob({
            type: "start-fraud-audit-report-generation",
            communityId: auditedCommunity.id,
            selectedFraudAuditId: log.logId,
            exportType: "fraudAuditReport",
          });
          const book = await spreadsheet(job);
          assert.equal(book.worksheets[0].getCell("A2").value, expected[index]);
          assert.equal(book.worksheets[0].rowCount, index === 1 ? 3 : 2);
          assert.equal(book.worksheets[0].getCell("F2").value, "192.0.2.30");
        }
        const outside = await makeJob({
          type: "start-fraud-audit-report-generation",
          communityId: fixture.community.id,
          selectedFraudAuditId: logs![0].logId,
          exportType: "fraudAuditReport",
        });
        await assert.rejects(run(outside), /does not belong/);
        assert.equal(uploads.size, 5);
      },
    );
    await ctx.test(
      "community user sheets keep registration answers scoped and preserve base columns",
      async () => {
        const { community, group, author } = await deletionFixture(
          fixture,
          "reportusers",
        );
        const questions: YpStructuredQuestionData[] = [
          { type: "segment", text: "Info" },
          { type: "textField", text: "id" },
          { type: "textDescription", text: "Help" },
          { type: "textField", text: "Home town" },
          { type: "checkbox", text: "Confirmed" },
          { type: "textField", text: "Home town" },
          { type: "textField", text: "Login code", subType: "PaSsWoRd" },
          { type: "textField", text: "Login code" },
          {
            type: "radios",
            text: "Access",
            radioButtons: [
              { text: "PIN", isSpecify: true, subType: "password" },
            ],
          },
        ];
        await community.update({
          name: "Long [] /: ? * name, cut at 31 characters",
          configuration: { registrationQuestionsJson: questions },
        });
        await group.update({
          configuration: { registrationQuestionsJson: questions.slice(3) },
        });
        await author.update({
          private_profile_data: {
            registration_answers: [
              { id: "preserved" },
              { "Home town": "Here" },
              { Confirmed: false },
              { "Home town": "There" },
              { "Login code": "registration-secret" },
              { Access: "PIN:registration-secret" },
            ],
          },
          ssn: "0000",
        });
        await community.addCommunityUser(author);
        await group.addGroupUser(author);
        await community.addCommunityUser(user);
        const book = await spreadsheet(
          await makeJob({
            type: "start-xls-users-community-report-generation",
            communityId: community.id,
            exportType: "usersxls",
          }),
        );
        assert.equal(book.worksheets.length, 2);
        const [all, members] = book.worksheets;
        assert.equal(all.rowCount, 3);
        assert.equal(members.rowCount, 2);
        assert.equal(all.columnCount, 10);
        assert.equal(members.columnCount, 9);
        for (const sheet of book.worksheets)
          assert.doesNotMatch(
            JSON.stringify(sheet.getSheetValues()),
            /Access|registration-secret/,
          );
        assert.equal(all.getCell("A3").value, author.id);
        assert.equal(all.getCell("D3").value, "0000");
        assert.equal(all.getCell("F3").value, "preserved");
        assert.equal(members.getCell("F2").value, "Here");
        assert.equal(members.getCell("G2").value, false);
        assert.equal(members.getCell("H2").value, "There");
        assert.equal(members.getCell("I2").value ?? "", "");
        assert.ok(all.name.length <= 31);
      },
    );
    await checkGroupReports(fixture, { makeJob, generate, spreadsheet, base });
    const pairwise = () =>
      makeJob({
        type: "start-aoi-xls-report-generation",
        groupId: group.id,
        questionId: "52",
        utmSource: "red & blue",
        exportType: "xls",
      });
    await ctx.test(
      "All Our Ideas report includes choices, both vote sheets and ordered-pair Elo",
      async () => {
        const job = await pairwise();
        await assert.rejects(
          run({ ...job, groupId: group.id + 1 }),
          /owner or scope/,
        );
        const book = await spreadsheet(job);
        assert.deepEqual(
          book.worksheets.map((s) => s.name),
          ["Choices", "Winning Votes", "Losing Votes"],
        );
        assert.equal(book.worksheets[0].getCell("G2").value, "First");
        assert.equal(book.worksheets[0].getCell("G3").value, "Second");
        assert.equal(book.worksheets[0].getCell("H2").value, 1031);
        assert.equal(book.worksheets[0].getCell("H3").value, 969);
        for (const votes of book.worksheets.slice(1)) {
          assert.equal(votes.rowCount, 2);
          assert.equal(votes.getCell("J2").value, "test");
        }
        assert.equal(requests.length, 3);
        for (const path of requests)
          assert.equal(
            new URL(path, base).searchParams.get("utm_source"),
            "red & blue",
          );
        await run(job);
        assert.equal(requests.length, 3);
      },
    );
    await ctx.test(
      "report upload failure never publishes a signed URL or a completed status",
      async () => {
        const job = await pairwise();
        fail = true;
        try {
          await assert.rejects(run(job));
        } finally {
          fail = false;
        }
        const record = await db.AcBackgroundJob.findByPk(job.jobId, {
          rejectOnEmpty: true,
        });
        assert.equal(record.progress, 0);
        assert.equal(record.error, "Error exporting choice votes");
        assert.deepEqual(record.data, {});
        await spreadsheet(job);
      },
    );
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    server.close();
    await once(server, "close");
  }
}
