import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import type { BulkConfig } from "../../src/models/documents.js";

export async function checkManagement({
  ctx,
  db,
  user,
  domain,
  community,
  group,
  request,
  jobs,
  origin,
}: HttpFixture) {
  const client = { ip_address: "127.0.0.1", user_agent: "Test" };
  const author = { ...client, user_id: user.id, status: "published" };
  const post = await db.Post.create({
    ...author,
    content_type: 0,
    name: "Management",
    description: "Fixture",
    group_id: group.id,
  });
  await ctx.test("category deletion requires an empty category", async () => {
    const body = { name: "Category", description: "HTTP fixture" };
    const response = await request("/categories/" + group.id, "POST", body);
    assert.equal(response.status, 200);
    const category = (await response.json()) as { id: number };
    const path = "/categories/" + category.id;
    assert.equal((await request(path)).status, 200);
    assert.equal(
      (await request(path, "PUT", { ...body, name: "Renamed" })).status,
      200,
    );
    await post.update({ category_id: category.id });
    assert.deepEqual(await (await request(path + "/getPostsCount")).json(), {
      count: 1,
    });
    assert.equal((await request(path, "DELETE")).status, 401);
    await post.update({ category_id: null });
    assert.equal((await request(path, "DELETE")).status, 200);
    assert.equal(await db.Category.findByPk(category.id), null);
  });

  await ctx.test(
    "organization CRUD, admins, membership and domain counters",
    async () => {
      const before = (await domain.reload()).counter_organizations ?? 0;
      const response = await request("/organizations/" + domain.id, "POST", {
        name: "Association",
        public: true,
      });
      assert.equal(response.status, 200);
      const record = (await response.json()) as { id: number };
      const organization = await db.Organization.findByPk(record.id, {
        rejectOnEmpty: true,
      });
      assert.ok(await organization.hasOrganizationAdmin(user.id));
      assert.equal((await domain.reload()).counter_organizations, before + 1);
      const path = "/organizations/" + record.id;
      assert.equal((await request(path)).status, 200);
      assert.equal(
        (await request(path, "PUT", { name: "Updated", public: true })).status,
        200,
      );
      const organizations = (await (
        await request("/organizations/" + domain.id + "/domainOrganizations")
      ).json()) as { id: number; name: string }[];
      assert.equal(
        organizations.find((o) => o.id === record.id)?.name,
        "Updated",
      );
      const member = path + "/" + user.id;
      assert.deepEqual(
        await (await request(member + "/add_user", "POST", {})).json(),
        { email: user.email },
      );
      assert.ok(await organization.hasOrganizationUser(user.id));
      assert.equal(
        (await request(member + "/remove_user", "DELETE")).status,
        200,
      );
      assert.ok(!(await organization.hasOrganizationUser(user.id)));
      assert.equal((await request(path, "DELETE")).status, 200);
      assert.equal((await domain.reload()).counter_organizations, before);
    },
  );

  await ctx.test(
    "ratings serialize first submissions and handle zero, replacement and last removal",
    async () => {
      const path = "/ratings/" + post.id + "/2";
      const totals = async () =>
        (await post.reload()).public_data?.ratings?.[2];
      const rate = (value: number | string) =>
        request(path, "POST", { value, ratingValCode: "test" });
      const responses = await Promise.all([rate(0), rate("0")]);
      assert.deepEqual(
        responses.map((r) => r.status),
        [200, 200],
      );
      assert.deepEqual(await totals(), { count: 1, sum: 0, averageRating: 0 });
      assert.equal((await rate("3")).status, 200);
      assert.deepEqual(await totals(), { count: 1, sum: 3, averageRating: 3 });
      assert.equal((await rate("bad")).status, 400);
      const rows = await db.Rating.findAll({ where: { post_id: post.id } });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].data?.browserFingerprint, "test");
      assert.equal((await request(path, "DELETE")).status, 200);
      assert.deepEqual(await totals(), {
        count: 0,
        sum: 0,
        averageRating: null,
      });
      assert.equal((await request(path, "DELETE")).status, 404);
    },
  );

  const foreign = await db.User.create({
    name: "Other tenant",
    status: "active",
  });
  const elsewhere = await db.Community.create({
    ...client,
    name: "Elsewhere",
    hostname: "elsewhere",
    domain_id: domain.id,
    access: 1,
    user_id: foreign.id,
  });
  await ctx.test(
    "bulk edits check the update's community and never send messages from a preview",
    async () => {
      const path = "/bulk_status_updates/" + community.id;
      const other = await db.BulkStatusUpdate.create({
        name: "Other tenant",
        community_id: elsewhere.id,
        user_id: foreign.id,
      });
      const denied = await request("/bulk_status_updates/" + other.id, "PUT", {
        name: "Incorrect",
      });
      assert.equal(denied.status, 401);
      assert.equal((await other.reload()).name, "Other tenant");
      assert.equal(
        (
          await request(
            path + "/" + other.id + "/perform_bulk_status_update",
            "PUT",
            {},
          )
        ).status,
        404,
      );
      const response = await request(path, "POST", {
        name: "This tenant",
        emailHeader: "Hello",
      });
      assert.equal(response.status, 200);
      const update = (await response.json()) as {
        id: number;
        config: BulkConfig;
        templates: unknown[];
      };
      assert.deepEqual(update.templates, []);
      const selected = update.config.groups
        .find((item) => item.id === group.id)
        ?.posts.find((item) => item.id === post.id);
      assert.ok(selected);
      selected.newOfficialStatus = 4;
      const updatePath = "/bulk_status_updates/" + update.id;
      assert.equal(
        (await request(updatePath, "PUT", { name: "Revised" })).status,
        200,
      );
      const start = jobs.length;
      assert.equal(
        (await request(updatePath + "/sendTest", "PUT", {})).status,
        200,
      );
      assert.equal(jobs.length, start);
      const target = path + "/" + update.id;
      assert.equal(
        (
          await request(target + "/updateConfig", "PUT", {
            configName: "community_id",
            configValue: elsewhere.id,
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await request(target + "/updateConfig", "PUT", {
            configName: "config",
            configValue: update.config,
          })
        ).status,
        200,
      );
      const grouped = await request(
        "/users/" + user.id + "/status_update/" + update.id,
      );
      assert.equal(grouped.status, 200);
      const summary = (await grouped.json()) as {
        config: { groups: { statuses: { official_status: number }[] }[] };
      };
      assert.equal(summary.config.groups[0].statuses[0].official_status, 4);
      assert.equal(
        (await request(target + "/perform_bulk_status_update", "PUT", {}))
          .status,
        202,
      );
      assert.equal(jobs.at(-1)?.name, "process-notification-delivery");
      assert.deepEqual(jobs.at(-1)?.data, { bulkStatusUpdateId: update.id });
      assert.equal((await request(target, "DELETE")).status, 200);
    },
  );
  await ctx.test(
    "external exports require a key and admin access to every matched community",
    async () => {
      const identifier = "contact-123";
      await community.update({
        configuration: { ...community.configuration, externalId: identifier },
      });
      await community.addCommunityAdmin(user);
      const point = await db.Point.create({
        ...author,
        post_id: post.id,
        content: "Included",
        value: 1,
      });
      const remoteGroup = await db.Group.create({
        name: "Other",
        user_id: foreign.id,
        community_id: elsewhere.id,
        access: 1,
      });
      const otherPost = await db.Post.create({
        ...author,
        content_type: 0,
        name: "Excluded",
        description: "Other",
        group_id: remoteGroup.id,
      });
      await db.Point.create({
        ...author,
        post_id: otherPost.id,
        content: "Excluded",
        value: 1,
      });
      const apiKey = (await user.reload()).private_profile_data?.apiKey;
      assert.ok(apiKey);
      const url = origin + "/externalIds/" + identifier + "/points";
      const get = (query = "") =>
        fetch(url + query, { headers: { "X-API-KEY": apiKey } });
      assert.equal((await fetch(url)).status, 401);
      const response = await get("?byHelpfulCount=true&postId=" + post.id);
      assert.equal(response.status, 200);
      const body = (await response.json()) as {
        count: number;
        rows: { id: number; User: { private_profile_data: unknown } }[];
      };
      assert.equal(body.count, 1);
      assert.equal(body.rows[0].id, point.id);
      assert.deepEqual(body.rows[0].User.private_profile_data, {
        registration_answers: ["private-answer"],
      });
      assert.ok(!JSON.stringify(body).includes(apiKey));
      assert.deepEqual(await (await get("?postId=" + otherPost.id)).json(), {
        count: 0,
        rows: [],
      });
      await elsewhere.update({ configuration: { externalId: identifier } });
      assert.equal((await get()).status, 401);
    },
  );
}
