import assert from "node:assert/strict";
import type { StorageEngine } from "multer";
import type { Transaction } from "sequelize";
import type { HttpFixture } from "../backendHttp.js";

export async function checkImages({
  ctx,
  db,
  user,
  group,
  request,
  jobs,
  community,
  domain,
  redisClient,
}: HttpFixture) {
  const client = { user_agent: "test", ip_address: "127.0.0.1" };
  await ctx.test(
    "a failed header association rolls back the whole idea and preserves the cached page and vote allowance",
    async () => {
      const target = await db.Group.create({
        name: "Ideas with covers",
        community_id: community.id,
        access: db.Group.ACCESS_PUBLIC,
        configuration: { maxNumberOfGroupVotes: 1 },
      });
      const image = await db.Image.create({ ...client, user_id: user.id });
      const create = () =>
        request("/posts/" + target.id, "POST", {
          name: "One idea",
          pointFor: "First argument",
          coverMediaType: "image",
          uploadedHeaderImageId: image.id,
        });
      const key = "cache:posts:{" + target.id + "}";
      await redisClient.setEx(key, 60, "original");
      const snapshot = async () => ({
        posts: await db.Post.unscoped().count({
          where: { group_id: target.id },
        }),
        points: await db.Point.unscoped().count({
          where: { group_id: target.id },
        }),
        revisions: await db.PostRevision.count(),
        pointRevisions: await db.PointRevision.count(),
        votes: await db.Endorsement.count({ where: { user_id: user.id } }),
        counters: (
          await Promise.all([
            target.reload(),
            community.reload(),
            domain.reload(),
          ])
        ).map((row) => [row.counter_posts, row.counter_points]),
        member: await target.hasGroupUser(user),
        jobs: jobs.length,
        cache: await redisClient.get(key),
      });
      const before = await snapshot();
      const headers = db.sequelize.model("PostHeaderImage");
      const hook = "fail-header-write";
      let lookup: Transaction | null | undefined;
      let association: Transaction | null | undefined;
      db.Image.addHook("beforeFind", hook, (options) => {
        lookup = options.transaction;
      });
      headers.addHook("afterBulkCreate", hook, (_, options) => {
        association = options.transaction;
        throw new Error("Image association failed");
      });
      try {
        assert.equal((await create()).status, 500);
      } finally {
        db.Image.removeHook("beforeFind", hook);
        headers.removeHook("afterBulkCreate", hook);
      }
      assert.ok(association);
      assert.equal(lookup, association);
      assert.deepEqual(await snapshot(), before);
      assert.equal(await image.countPostHeaderImages(), 0);

      const retry = await create();
      assert.equal(retry.status, 200);
      const { id } = (await retry.json()) as { id: number };
      assert.equal(await image.hasPostHeaderImage(id), true);
      assert.equal(await redisClient.get(key), null);
      const result = await request(
        "/groups/" + target.id + "/posts/top/null/open",
      );
      assert.equal(result.status, 200);
      const { posts } = (await result.json()) as {
        posts: { id: number; PostHeaderImages: { id: number }[] }[];
      };
      assert.deepEqual(
        posts.map((post) => [
          post.id,
          post.PostHeaderImages.map((header) => header.id),
        ]),
        [[id, [image.id]]],
      );
    },
  );

  const post = await db.Post.create({
    ...client,
    name: "Photo contest",
    description: "Entry",
    status: "published",
    content_type: 0,
    user_id: user.id,
    group_id: group.id,
  });
  const path = "/images/" + post.id + "/user_images";
  await ctx.test(
    "upload filters multipart files and rolls back storage if image persistence fails",
    async (t) => {
      const { ImageUploadController } =
        await import("../../src/controllers/images/ImageUploadController.js");
      let cleanupCount = 0;
      const storage: StorageEngine = {
        _handleFile(_req, file, done) {
          file.stream.on("end", () =>
            done(
              null,
              Object.assign(
                { size: 3 },
                {
                  small: {
                    ACL: "public-read",
                    Location: "https://fixture.invalid/image-1.png",
                  },
                },
              ),
            ),
          );
          file.stream.resume();
        },
        _removeFile(_req, _file, done) {
          cleanupCount++;
          done(null);
        },
      };
      t.mock.method(ImageUploadController, "storage", async () => storage);
      const upload = (type: string, session = true) => {
        const body = new FormData();
        body.append("file", new Blob(["png"], { type }), "fixture.png");
        return request("/images", "POST", body, session);
      };
      assert.equal((await upload("image/png", false)).status, 401);
      assert.equal((await upload("text/plain")).status, 400);
      assert.equal((await request("/images", "POST", {})).status, 400);
      const response = await upload("image/png");
      assert.equal(response.status, 200);
      const result = (await response.json()) as {
        user_id: number;
        formats: string;
        original_filename: string;
      };
      assert.equal(result.user_id, user.id);
      assert.equal(result.original_filename, "fixture.png");
      assert.deepEqual(JSON.parse(result.formats), [
        "https://fixture.invalid/image-1.png",
      ]);
      t.mock.method(
        db.Image,
        "create",
        async () => {
          throw new Error("Simulated image persistence failure");
        },
        { times: 1 },
      );
      assert.equal((await upload("image/webp")).status, 500);
      assert.equal(cleanupCount, 1);
    },
  );
  await ctx.test(
    "image comments follow the post and edits leave shared images in place",
    async () => {
      const first = await db.Image.create({ ...client, user_id: user.id });
      const second = await db.Image.create({ ...client, user_id: user.id });
      const unrelated = await db.Image.create({ ...client, user_id: user.id });
      const other = await db.User.create({
        name: "Other uploader",
        status: "active",
      });
      const foreign = await db.Image.create({ ...client, user_id: other.id });
      const add = (id: number) =>
        request(path, "POST", {
          uploadedPostUserImageId: id,
          photographerName: "First",
        });
      assert.equal((await add(foreign.id)).status, 404);
      assert.equal((await add(first.id)).status, 200);
      assert.deepEqual(jobs.at(-1)?.data, {
        type: "post-review-and-annotate-images",
        postId: String(post.id),
      });
      await group.addGroupHeaderImage(first);
      assert.deepEqual(
        ((await (await request(path)).json()) as { id: number }[]).map(
          (i) => i.id,
        ),
        [first.id],
      );
      const base = "/images/" + first.id;
      assert.equal(
        (
          await request(base + "/comment", "POST", {
            comment: { content: "Great photo" },
          })
        ).status,
        200,
      );
      assert.deepEqual(await (await request(base + "/commentsCount")).json(), {
        count: 1,
      });
      const comments = (await (await request(base + "/comments")).json()) as {
        post_id: number;
        PointRevisions: { content: string }[];
      }[];
      assert.equal(comments[0].post_id, post.id);
      assert.equal(comments[0].PointRevisions[0].content, "Great photo");
      const edit = (oldId: number, id?: number) =>
        request(path, "PUT", {
          oldUploadedPostUserImageId: oldId,
          uploadedPostUserImageId: id,
          photographerName: "Revised",
        });
      assert.equal((await edit(unrelated.id, second.id)).status, 404);
      assert.equal((await edit(first.id)).status, 200);
      assert.equal((await first.reload()).photographer_name, "Revised");
      assert.equal((await edit(first.id, second.id)).status, 200);
      assert.ok(await post.hasPostUserImage(second));
      assert.ok(!(await post.hasPostUserImage(first)));
      assert.ok(await group.hasGroupHeaderImage(first));
      assert.ok(!(await first.reload()).deleted);
      const remove = (id: number) =>
        request("/images/" + post.id + "/" + id + "/user_images", "DELETE");
      assert.equal((await remove(unrelated.id)).status, 404);
      assert.ok(await db.Image.findByPk(unrelated.id));
      assert.equal((await remove(second.id)).status, 200);
      assert.equal(await db.Image.findByPk(second.id), null);
      assert.deepEqual(await (await request(path)).json(), []);
    },
  );
}
