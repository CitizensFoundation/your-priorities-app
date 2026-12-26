import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { HttpFixture } from "../backendHttp.js";

export async function checkAnalytics({
  ctx,
  db,
  domain,
  user,
  request,
  redisClient,
}: HttpFixture) {
  const client = {
    ip_address: "127.0.0.1",
    user_agent: "statistics-test",
    user_id: user.id,
  };
  const community = await db.Community.create({
    ...client,
    name: "Stats",
    hostname: "stats",
    access: 1,
    domain_id: domain.id,
    configuration: { externalId: "ext", projectId: 9 },
  });
  const group = await db.Group.create({
    name: "Stats",
    user_id: user.id,
    community_id: community.id,
    access: 1,
  });
  const base = `/groups/${group.id}`;
  const postData = {
    ...client,
    description: "Description",
    content_type: 0,
    status: "published",
    group_id: group.id,
  };
  const posts = await Promise.all(
    ["2024-12-31", "2025-01-01", "2025-01-01", "2025-03-02"].map((date, i) =>
      db.Post.create({
        ...postData,
        name: "Stat " + i,
        created_at: new Date(date + "T12:00:00"),
      }),
    ),
  );

  await ctx.test(
    "analytics counts days, months, years and only voting activities under each scope",
    async () => {
      await db.Point.create({
        ...client,
        content: "Point",
        value: 1,
        status: "published",
        post_id: posts[0].id,
      });
      for (const type of [
        "activity.post.opposition.new",
        "activity.point.helpful.new",
        "activity.report.content",
      ]) {
        await db.AcActivity.create({
          type,
          status: "active",
          group_id: group.id,
          user_id: user.id,
          access: db.AcActivity.ACCESS_GROUP,
        });
      }
      const expected = {
        finalDays: [
          { x: "2024-12-31", y: 1 },
          { x: "2025-01-01", y: 2 },
          { x: "2025-03-02", y: 1 },
        ],
        finalMonths: [
          { x: "2024-12", y: 1 },
          { x: "2025-01", y: 2 },
          { x: "2025-03", y: 1 },
        ],
        finalYears: [
          { x: "2024", y: 1 },
          { x: "2025", y: 3 },
        ],
      };
      for (const path of [base, `/communities/${community.id}`]) {
        for (const metric of ["posts", "points", "votes"]) {
          const url = path + "/stats_" + metric;
          const fresh = await request(url);
          assert.equal(fresh.status, 200);
          const result = (await fresh.json()) as typeof expected;
          if (metric === "posts") assert.deepEqual(result, expected);
          else
            assert.equal(result.finalYears[0].y, metric === "points" ? 1 : 2);
          assert.deepEqual(await (await request(url)).json(), result);
        }
      }
      const root = await request(`/domains/${domain.id}/stats_posts`);
      assert.equal(root.status, 200);
      assert.ok(
        await redisClient.get(`cachev4:stats_posts${domain.id}_domain`),
      );
      assert.ok(
        (await redisClient.ttl(`cachev4:stats_votes_${group.id}_group`)) > 0,
      );
    },
  );

  await ctx.test(
    "analytics services keep group filters, site settings, event properties and cached results",
    async (t) => {
      const calls: { url: URL; body: string; authorization?: string }[] = [];
      const server = createServer(async (req, res) => {
        let body = "";
        for await (const part of req) body += part.toString();
        const url = new URL(req.url ?? "/", "http://test.invalid");
        calls.push({ url, body, authorization: req.headers.authorization });
        if (url.pathname === "/event/") {
          res.statusCode = 202;
          res.end();
          return;
        }
        if (url.pathname.startsWith("/favicon/")) {
          res.end(Buffer.from([1, 2, 3]));
          return;
        }
        if (url.pathname.startsWith("/wordclouds/")) {
          res.statusCode = 503;
          res.end();
          return;
        }
        res.end(JSON.stringify({ ready: true }));
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      assert.ok(address && typeof address === "object");
      const origin = `http://127.0.0.1:${address.port}/`;
      const env = {
        AC_ANALYTICS_BASE_URL: origin,
        AC_ANALYTICS_CLUSTER_ID: "test",
        AC_ANALYTICS_KEY: "local",
        PLAUSIBLE_BASE_URL: origin + "api/v1/",
        PLAUSIBLE_EVENT_BASE_URL: origin,
        PLAUSIBLE_SITE_NAME: "trial.invalid",
        PLAUSIBLE_API_KEY: "test-token",
      };
      t.after(async () => {
        for (const k of Object.keys(env)) delete process.env[k];
        server.close();
        await once(server, "close");
      });
      Object.assign(process.env, env);
      for (let n = 0; n < 2; n++)
        assert.deepEqual(
          await (await request(base + "/similarities_weights")).json(),
          { ready: true },
        );
      assert.equal(calls.length, 1);
      assert.equal(
        calls[0].url.pathname,
        `/similarities_weights/group/test/${group.id}`,
      );
      assert.deepEqual(await (await request(base + "/wordcloud")).json(), {
        nodata: true,
      });
      const proxy = await request(base + "/plausibleStatsProxy", "PUT", {
        plausibleUrl:
          "/api/v1/stats/timeseries?period=all&statsBegin=2000-01-01&filters=event:name==pageview",
      });
      assert.equal(proxy.status, 200);
      const call = calls.at(-1)!;
      assert.equal(call.authorization, "Bearer test-token");
      assert.equal(
        call.url.searchParams.get("filters"),
        "event:name==pageview;event:props:groupId==" + group.id,
      );
      assert.match(call.url.searchParams.get("date") ?? "", /^2022-08-13,/);
      assert.equal(call.url.searchParams.get("period"), "custom");
      assert.equal(
        (
          await request(
            base + "/realtime-visitors/getPlausibleSeries?period=7d",
          )
        ).status,
        200,
      );
      assert.equal(
        calls.at(-1)?.url.pathname,
        "/api/v1/stats/realtime/visitors",
      );
      assert.equal(
        calls.at(-1)?.url.searchParams.get("site_id"),
        "trial.invalid",
      );
      const icon = await request("/users/PlausibleFavIcon/test");
      assert.deepEqual(
        Buffer.from(await icon.arrayBuffer()),
        Buffer.from([1, 2, 3]),
      );
      const { addPlausibleEvent } =
        await import("../../src/services/engine/analytics/plausible/events.js");
      await addPlausibleEvent("pageview", {
        postId: posts[0].id,
        body: {
          type: "pageview",
          url: "https://test.invalid/",
          originalQueryString: "ref=trial",
          userAutoTranslate: "TRUE",
          props: { label: "test" },
        },
      });
      const event = JSON.parse(calls.at(-1)!.body);
      assert.equal(event.url, "https://test.invalid/?ref=trial");
      assert.deepEqual(JSON.parse(event.props), {
        groupId: group.id,
        communityId: community.id,
        postId: posts[0].id,
        projectId: 9,
        userId: -1,
        externalId: "ext",
        label: "test",
        userAutoTranslate: true,
      });
    },
  );
}
