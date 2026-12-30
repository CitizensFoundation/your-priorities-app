import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";

export async function checkPairwise({
  ctx,
  group,
  community,
  db,
  user,
  redisClient,
  request,
  jobs,
}: HttpFixture) {
  const base = `/allOurIdeas/${group.id}`;
  await ctx.test(
    "All Our Ideas loads prompts, votes, skips and deactivates submissions pending moderation",
    async (t) => {
      const { pairwise } =
        await import("../../src/controllers/allOurIdeas/pairwise.js");
      await group.reload();
      await community.reload();
      const parentAccess = community.access;
      const original = group.configuration;
      const access = group.access;
      t.after(async () => {
        await group.update({ access, configuration: original });
        await community.update({ access: parentAccess });
      });
      await group.update({
        configuration: {
          ...original,
          allOurIdeas: { earl: { active: true, question_id: 52 } },
        },
      });
      const calls: { path: string; method: string; body?: object }[] = [];
      const prompt = {
        id: 12,
        left_choice_text: "First",
        right_choice_text: "Next",
        left_choice_id: 3,
        right_choice_id: 4,
        appearance_id: 11,
      };
      t.mock.method(
        pairwise,
        "request",
        async (path: string, method: string, body?: object) => {
          calls.push({ path, method, body });
          if (path.startsWith("/questions/52.json?"))
            return Response.json({ id: 52, picked_prompt_id: 3 });
          if (path === "/choices.json")
            return Response.json({
              id: 7,
              data: JSON.stringify({ content: "Trees" }),
              active: true,
            });
          return Response.json(prompt);
        },
      );
      const page = await request(base);
      assert.equal(page.status, 200);
      assert.deepEqual(await page.json(), {
        question: { id: 52, picked_prompt_id: 3 },
        prompt,
      });
      assert.match(calls[0].path, /visitor_identifier=test-participant/);
      const route = base + "/questions/52/prompts/3";
      assert.equal(
        (await request(route + "/votes", "POST", { question_id: 52 })).status,
        422,
      );
      assert.equal(calls.length, 2);
      const vote = await request(route + "/votes", "POST", {
        question_id: 52,
        direction: "left",
        appearance_lookup: 11,
      });
      assert.equal(vote.status, 200);
      assert.deepEqual(await vote.json(), {
        newleft: "First",
        newright: "Next",
        left_choice_id: 3,
        right_choice_id: 4,
        left_choice_url: "/questions/52/choices/3.json",
        right_choice_url: "/questions/52/choices/4.json",
        appearance_lookup: 11,
        prompt_id: 12,
      });
      assert.partialDeepStrictEqual(calls[2], {
        method: "PUT",
        path: "/questions/52/prompts/3/vote",
        body: {
          vote: {
            visitor_identifier: user.id,
            direction: "left",
            appearance_lookup: 11,
          },
        },
      });
      const denied = await request(
        route + "/skips",
        "POST",
        { question_id: 52 },
        false,
      );
      assert.equal(denied.status, 401);
      assert.equal(calls.length, 3);
      await group.update({ access: db.Group.ACCESS_PUBLIC });
      assert.equal(
        (await request(route + "/skips", "POST", { question_id: 52 }, false))
          .status,
        401,
      );
      await community.update({ access: db.Community.ACCESS_PUBLIC });
      const skip = await request(
        route + "/skips",
        "POST",
        { question_id: 52, cant_decide_reason: "Both" },
        false,
      );
      assert.equal(skip.status, 200);
      assert.partialDeepStrictEqual(calls[3], {
        method: "PUT",
        path: "/questions/52/prompts/3/skip.json",
        body: {
          skip: { visitor_identifier: "test-participant", skip_reason: "Both" },
        },
      });
      const added = await request(base + "/questions/52/addIdea", "POST", {
        newIdea: "Trees",
      });
      assert.equal(added.status, 200);
      assert.partialDeepStrictEqual(await added.json(), {
        active: false,
        flagged: false,
        choice_status: "inactive",
        choice: { data: { content: "Trees", choiceId: 7 } },
      });
      assert.deepEqual(calls.at(-1), {
        path: "/questions/52/choices/7.json",
        method: "PUT",
        body: { active: false },
      });
    },
  );

  await ctx.test(
    "All Our Ideas binds the question, report and progress to the group and requester",
    async (t) => {
      const original = (await group.reload()).configuration;
      t.after(async () => {
        await group.update({ configuration: original });
      });
      await group.update({
        configuration: {
          ...original,
          allOurIdeas: { earl: { active: true, question_id: 52 } },
        },
      });
      assert.equal(
        (
          await request(
            base + "/answers/start_report_creation?questionId=53",
            "PUT",
            {},
          )
        ).status,
        400,
      );
      const response = await request(
        base + "/answers/start_report_creation?questionId=52",
        "PUT",
        {},
      );
      assert.equal(response.status, 200);
      const { jobId } = (await response.json()) as { jobId: number };
      assert.ok(jobId);
      assert.partialDeepStrictEqual(jobs.at(-1), {
        name: "process-reports",
        priority: "critical",
        data: {
          type: "start-aoi-xls-report-generation",
          jobId,
          questionId: "52",
          userId: user.id,
        },
      });
      const status = await request(`${base}/${jobId}/report_creation_progress`);
      assert.equal(status.status, 200);
      assert.deepEqual(await status.json(), {
        id: jobId,
        data: {},
        progress: 5,
        error: null,
      });
      const job = await db.AcBackgroundJob.findByPk(jobId, {
        rejectOnEmpty: true,
      });
      const path = base + "/" + jobId + "/report_creation_progress";
      await job.update({
        internal_data: { ...job.internal_data, userId: user.id + 1 },
      });
      assert.equal((await request(path)).status, 403);
      await job.update({
        internal_data: {
          ...job.internal_data,
          userId: user.id,
          groupId: group.id + 1,
        },
      });
      assert.equal((await request(path)).status, 403);
    },
  );

  await ctx.test(
    "streamed analysis caches the complete answer for one hour",
    async () => {
      const { AiHelper } =
        await import("../../src/services/engine/allOurIdeas/aiHelper.js");
      process.env.OPENAI_API_KEY = "test-no-network";
      let helper: InstanceType<typeof AiHelper>;
      try {
        helper = new AiHelper();
      } finally {
        delete process.env.OPENAI_API_KEY;
      }
      const key = "survey-analysis";
      helper.redisClient = redisClient;
      helper.cacheKeyForFullResponse = key;
      await helper.streamWebSocketResponses(
        (async function* () {
          for (const content of ["A", "B", ""]) {
            yield {
              id: "chunk",
              model: "test",
              object: "chat.completion.chunk" as const,
              created: 1,
              choices: content
                ? [{ delta: { content }, finish_reason: null, index: 0 }]
                : [],
            };
          }
        })(),
      );
      assert.equal(await redisClient.get(key), "AB");
      const ttl = await redisClient.ttl(key);
      assert.ok(ttl > 3500 && ttl <= 3600);
    },
  );
}
