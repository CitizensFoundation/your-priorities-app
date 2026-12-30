import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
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

      const { importCollection } =
        await import("../../src/services/engine/analytics/manager.js");
      const { importAll } =
        await import("../../src/services/engine/analytics/importer.js");
      await t.test(
        "analytics importer includes linked media and metadata for all five record types",
        async () => {
          const video = await db.Video.create({
            ...client,
            formats: ["https://test.invalid/video.mp4"],
            viewable: true,
          });
          await posts[0].addPostVideo(video);
          await posts[0].update({
            cover_media_type: "video",
            public_data: { structuredAnswers: "Answer%!#xNext" },
          });
          const point = await db.Point.findOne({
            where: { post_id: posts[0].id },
            rejectOnEmpty: true,
          });
          const inputs = [
            ["domains", domain.id],
            ["communities", community.id],
            ["groups", group.id],
            ["posts", posts[0].id],
            ["points", point.id],
          ] as const;
          for (const [kind, id] of inputs) {
            await importCollection(kind, id);
            const last = calls.at(-1)!;
            assert.equal(last.url.pathname, `/${kind}/test/${id}`);
            const payload = JSON.parse(last.body);
            if (kind === "posts")
              assert.partialDeepStrictEqual(payload, {
                description: "Answer Next",
                videoUrl: "https://test.invalid/video.mp4",
                group_id: String(group.id),
                publicAccess: false,
              });
            if (kind === "points")
              assert.partialDeepStrictEqual(payload, {
                content: "Point",
                post_id: String(posts[0].id),
              });
          }
          const start = calls.length;
          await importAll(true);
          assert.ok(calls.length > start);
          assert.ok(
            calls
              .slice(start)
              .every((row) => row.url.pathname.startsWith("/posts/test/")),
          );
        },
      );
      async function importedPosts() {
        const start = calls.length;
        await importAll(true);
        return new Map(
          calls
            .slice(start)
            .map(
              ({ url, body }) =>
                [
                  Number(url.pathname.split("/").at(-1)),
                  JSON.parse(body) as Record<string, unknown>,
                ] as const,
            ),
        );
      }
      await t.test(
        "analytics descriptions fall back only to published, non-deleted replies",
        async () => {
          const [blocked, removed, visible] = await db.Post.bulkCreate(
            ["Blocked", "Removed", "Visible"].map((name) => ({
              ...postData,
              name,
              description: "",
            })),
          );
          const reply = {
            ...client,
            group_id: group.id,
            status: "published",
            value: 1,
          };
          await db.Point.bulkCreate([
            {
              ...reply,
              post_id: blocked.id,
              status: "blocked",
              content: "Private reply",
            },
            {
              ...reply,
              post_id: removed.id,
              deleted: true,
              content: "Deleted reply",
            },
            {
              ...reply,
              post_id: visible.id,
              status: "blocked",
              content: "Unpublished",
            },
            { ...reply, post_id: visible.id, content: "Public reply" },
          ]);
          const rows = await importedPosts();
          assert.deepEqual(
            [blocked, removed, visible].map(
              (post) => rows.get(post.id)?.description,
            ),
            ["", "", "Public reply"],
          );
          await importCollection("posts", blocked.id);
          assert.equal(JSON.parse(calls.at(-1)!.body).description, "");
        },
      );
      await t.test(
        "analytics excludes posts of deleted groups and communities while cleanup is pending",
        async () => {
          const parent = await db.Community.create({
            ...client,
            name: "Removed",
            hostname: "removed-stats",
            access: db.Community.ACCESS_PUBLIC,
            domain_id: domain.id,
          });
          const [removed, child] = await db.Group.bulkCreate(
            [community.id, parent.id].map((community_id) => ({
              name: "Hidden",
              user_id: user.id,
              community_id,
              access: db.Group.ACCESS_PUBLIC,
            })),
          );
          const [first, second, tombstone] = await db.Post.bulkCreate([
            { ...postData, group_id: removed.id, name: "Group deleted" },
            { ...postData, group_id: child.id, name: "Community deleted" },
            { ...postData, name: "Post deleted", deleted: true },
          ]);
          await removed.update({ deleted: true });
          await parent.update({ deleted: true });
          const rows = await importedPosts();
          assert.equal(rows.get(tombstone.id)?.status, "deleted");
          assert.equal(rows.has(first.id), false);
          assert.equal(rows.has(second.id), false);
          const start = calls.length;
          for (const post of [first, second])
            await importCollection("posts", post.id);
          assert.equal(calls.length, start);
        },
      );
    },
  );

  await ctx.test(
    "activity CSV files retain relationships and generate independent identifiers for every export",
    async (t) => {
      const { communityCsv, writeCsv } =
        await import("../../src/services/engine/analytics/export_anon_community_activities.js");
      const dir = await mkdtemp(join(tmpdir(), "yp-csv-"));
      t.after(() => rm(dir, { recursive: true, force: true }));
      await community.addCommunityUser(user);
      const post = posts[0];
      await post.update({ name: 'An "example", here' });
      const point = await db.Point.findOne({
        where: { post_id: post.id },
        rejectOnEmpty: true,
      });
      for (const type of [
        "activity.point.new",
        "activity.point.unhelpful.new",
      ]) {
        await db.AcActivity.create({
          type,
          status: "active",
          user_id: user.id,
          group_id: group.id,
          post_id: post.id,
          point_id: point.id,
          community_id: community.id,
          access: db.AcActivity.ACCESS_GROUP,
        });
      }
      const english = async () => "Local translation";
      const csv = await communityCsv(community.id, english);
      assert.equal(csv.users.length, 2);
      assert.equal(csv.activities.length, 3);
      assert.equal(csv.points.length, 2);
      assert.equal(csv.posts.length, 2);
      assert.ok(csv.posts[1].includes('"An ""example"", here"'));
      for (const row of csv.activities.slice(1)) {
        assert.ok(row.includes(csv.users[1]));
        assert.ok(row.includes(csv.posts[1].split(",")[0]));
        assert.ok(row.includes(csv.points[1].split(",")[0]));
      }
      assert.notEqual(
        csv.users[1],
        (await communityCsv(community.id, english)).users[1],
      );
      const folder = join(dir, "out");
      await writeCsv(folder, csv);
      assert.equal(
        await readFile(join(folder, "posts.csv"), "utf8"),
        csv.posts.join("\n") + "\n",
      );
      await assert.rejects(writeCsv(folder, csv), /EEXIST/);
    },
  );
}
