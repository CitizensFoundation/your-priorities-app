import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
export async function checkNavigation({
  ctx,
  db,
  community,
  user,
  request,
}: HttpFixture) {
  await ctx.test(
    "post navigation agrees with list ordering across page boundaries and ties",
    async () => {
      const group = await db.Group.create({
        name: "Navigation",
        configuration: {},
        user_id: user.id,
        community_id: community.id,
        access: 0,
      });
      const posts = await db.Post.bulkCreate(
        Array.from({ length: 24 }, (_, index) => ({
          group_id: group.id,
          user_id: user.id,
          name: "Post " + index,
          description: "Navigation",
          status: "published",
          content_type: db.Post.CONTENT_IDEA,
          ip_address: "127.0.0.1",
          user_agent: "test",
          created_at: new Date(1700000000000 + Math.floor(index / 2) * 1000),
          counter_endorsements_up: Math.floor(index / 3),
          counter_points: index % 4,
        })),
      );
      assert.equal(posts.length, 24);
      for (const filter of [
        "newest",
        "oldest",
        "top",
        "most_debated",
        "alphabetical",
        "random",
      ]) {
        const query = "randomSeed=fixed";
        const list = async (offset: number) => {
          const result = await request(
            "/groups/" +
              group.id +
              "/posts/" +
              filter +
              "/null/open?" +
              query +
              "&offset=" +
              offset,
          );
          assert.equal(result.status, 200, filter);
          return (
            (await result.json()) as { posts: { id: number }[] }
          ).posts.map((p) => p.id);
        };
        const ids = [...(await list(0)), ...(await list(20))];
        assert.equal(new Set(ids).size, 24, filter);
        for (const index of [0, 19, 20, 23]) {
          const result = await request(
            "/posts/" +
              ids[index] +
              "/navigation?" +
              query +
              "&filter=" +
              filter,
          );
          assert.equal(result.status, 200, filter);
          const info = (await result.json()) as {
            previousPostId?: number;
            nextPostId?: number;
            currentPostIndex: number;
            totalPostsCount: number;
          };
          assert.equal(info.totalPostsCount, 24, filter);
          assert.equal(info.currentPostIndex, index + 1, filter);
          assert.equal(info.previousPostId, ids[index - 1], filter);
          assert.equal(info.nextPostId, ids[index + 1], filter);
        }
      }
    },
  );

  await ctx.test(
    "custom ratings only enter the top ranking once multiple scores are present",
    async () => {
      const group = await db.Group.create({
        name: "Rating",
        configuration: {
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
        },
        user_id: user.id,
        community_id: community.id,
        access: 0,
      });
      const base = {
        group_id: group.id,
        user_id: user.id,
        name: "Test",
        description: "Ranking",
        status: "published",
        content_type: db.Post.CONTENT_IDEA,
        ip_address: "127.0.0.1",
        user_agent: "test",
      };
      const [one, two, none] = await db.Post.bulkCreate(
        [1, 2, 3].map((counter_endorsements_up) => ({
          ...base,
          counter_endorsements_up,
        })),
      );
      const rating = {
        ip_address: "127.0.0.1",
        user_agent: "test",
        type_index: 0,
        user_id: user.id,
      };
      await db.Rating.bulkCreate([
        { ...rating, value: 5, post_id: one.id },
        { ...rating, value: 3, post_id: two.id },
        { ...rating, value: 4, post_id: two.id },
      ]);
      const response = await request(
        "/groups/" + group.id + "/posts/top/null/open",
      );
      assert.equal(response.status, 200);
      const result = (await response.json()) as { posts: { id: number }[] };
      assert.deepEqual(
        result.posts.map((p) => p.id),
        [two.id, none.id, one.id],
      );
      const navigation = await request(
        "/posts/" + none.id + "/navigation?filter=top",
      );
      assert.equal(navigation.status, 200);
      const info = (await navigation.json()) as {
        nextPostId: number;
        previousPostId: number;
        currentPostIndex: number;
      };
      assert.equal(info.currentPostIndex, 2);
      assert.equal(info.previousPostId, two.id);
      assert.equal(info.nextPostId, one.id);
    },
  );
}
