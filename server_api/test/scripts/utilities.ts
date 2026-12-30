import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { analyzeEndorsementsByCountry } from "../../src/scripts/analyzeEndorsementsByCountry.js";
import { createInvitesAndShow } from "../../src/scripts/createInvitesAndShow.js";
import { displayAuthorForPost } from "../../src/scripts/displayAuthorForPost.js";
import { refreshAcApiPostIdsForCommunity } from "../../src/scripts/gallery/refreshAcApiPostIdsForCommunity.js";
import { loadTestCreateDummyContentForGroup } from "../../src/scripts/loadTestCreateDummyContentForGroup.js";

import { Reader } from "@maxmind/geoip2-node";

export async function checkUtilitiesCommands(fixture: WorkerFixture) {
  const { ctx, db, user, jobs } = fixture;
  await ctx.test(
    "issued invite links are distinct, expire after 30 days and send no mail",
    async () => {
      const { community, domain } = await deletionFixture(
        fixture,
        "invite-urls",
      );
      const start = Date.now(),
        before = jobs.length;
      const urls = await createInvitesAndShow(db, [
        String(community.id),
        String(user.id),
        "3",
        "Survey",
      ]);
      assert.equal(new Set(urls).size, 3);
      for (const url of urls) {
        const { hostname, pathname } = new URL(url);
        assert.equal(hostname, community.hostname + "." + domain.domain_name);
        assert.match(pathname, /^\/user\/accept\/invite\/[0-9a-f]{40}$/);
        const invite = await db.Invite.findOne({
          where: { token: pathname.split("/").at(-1) },
          rejectOnEmpty: true,
        });
        assert.equal(invite.metadata?.campaignName, "Survey");
        assert.equal(invite.from_user_id, user.id);
        assert.equal(invite.community_id, community.id);
        assert.ok(
          invite.expires_at &&
            invite.expires_at.getTime() >= start + 30 * 86400000,
        );
      }
      assert.equal(jobs.length, before);
    },
  );
  await ctx.test(
    "local geographic counts, author lookup and low-priority refreshes use the requested post scope",
    async (t) => {
      const { group, post, community, author, client } = await deletionFixture(
        fixture,
        "command-utilities",
      );
      const { default: queue } =
        await import("../../src/services/workers/queue.cjs");
      const sent: unknown[] = [];
      t.mock.method(queue, "enqueue", async (...args: unknown[]) => {
        sent.push(args);
      });
      assert.equal(
        await refreshAcApiPostIdsForCommunity(db, [String(community.id)]),
        1,
      );
      assert.deepEqual(sent, [
        [
          "process-similarities",
          { type: "update-collection", postId: post.id },
          "low",
        ],
      ]);
      const email = "author-detail@example.invalid";
      await author.update({ email });
      assert.deepEqual(await displayAuthorForPost(db, [String(post.id)]), {
        name: author.name,
        email,
      });
      t.mock.method(Reader, "open", async () => ({
        country(ip: string) {
          if (ip === "127.0.0.1") throw new Error("not found");
          return { country: { names: { en: "Example" } } };
        },
      }));
      await db.Endorsement.create({
        ...client,
        ip_address: "127.0.0.1",
        post_id: post.id,
        user_id: user.id,
        value: -1,
        status: "active",
      });
      assert.deepEqual(
        await analyzeEndorsementsByCountry(db, [String(post.id), "dummy.mmdb"]),
        {
          Example: { total: 1, up: 1, down: 0 },
          Unknown: { total: 1, up: 0, down: 1 },
        },
      );
      assert.equal(
        await loadTestCreateDummyContentForGroup(db, [String(group.id), "3"]),
        3,
      );
      assert.equal(
        await db.Post.count({
          where: { group_id: group.id, user_agent: "script" },
        }),
        3,
      );
    },
  );
}
