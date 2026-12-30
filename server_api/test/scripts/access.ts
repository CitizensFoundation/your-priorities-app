import assert from "node:assert/strict";
import { deletionFixture } from "../workers/deletion.js";
import { waitForBlock } from "../workers/overlap.js";
import { completed } from "../../src/utils/callback.js";
import type { WorkerFixture } from "../workers/index.js";
import { addUserToOrganization } from "../../src/scripts/addUserToOrganization.js";
import { setAdminOnAll } from "../../src/scripts/setAdminOnAll.js";
import { setDomainAdmin } from "../../src/scripts/setDomainAdmin.js";
import { setUserOnAll } from "../../src/scripts/setUserOnAll.js";
import { setMemberOfAll } from "../../src/scripts/setMemberOfAll.js";
import { setUseNewVersion } from "../../src/scripts/change/setUseNewVersion.js";
import { addOidcToDomain } from "../../src/scripts/keys/addOidcToDomain.js";
import { setEarlQuestionIdOnGroup } from "../../src/scripts/setEarlQuestionIdOnGroup.js";
import { unlinkSsn } from "../../src/scripts/unlinkSsn.js";
import { addRatingUsersToGroup } from "../../src/scripts/addRatingUsersToGroup.js";
import { removeAllUsersFromHiddenPublicGroup } from "../../src/scripts/cleanups/removeAllUsersFromHiddenPublicGroup.js";

export async function checkAccessCommands(fixture: WorkerFixture) {
  const { db, ctx } = fixture;
  await ctx.test(
    "administration commands distinguish members from admins and ignore duplicate grants",
    async () => {
      const { domain, community, group, client, author } =
        await deletionFixture(fixture, "members");
      const email = "membership-test@example.invalid";
      await author.update({ email });
      const org = await db.Organization.create({
        ...client,
        name: "Club",
        access: 0,
        domain_id: domain.id,
      });
      const add = () =>
        addUserToOrganization(db, [String(author.id), String(org.id)]);
      assert.equal(await add(), 1);
      assert.equal(await add(), 0);
      await assert.rejects(setDomainAdmin(db, [email, "0"]), /Invalid domain/);
      assert.equal(await setDomainAdmin(db, [email, String(domain.id)]), 1);
      assert.equal(await setDomainAdmin(db, [email, String(domain.id)]), 0);
      assert.ok(await domain.hasDomainAdmin(author));
      assert.equal(await group.hasGroupAdmin(author), false);
      await setUserOnAll(db, [email]);
      await setMemberOfAll(db, [email]);
      assert.equal(await group.hasGroupAdmin(author), false);
      assert.equal(await org.hasOrganizationAdmin(author), false);
      assert.ok(await community.hasCommunityUser(author));
      assert.ok(await group.hasGroupUser(author));
      assert.ok(await org.hasOrganizationUser(author));
      await setAdminOnAll(db, [email]);
      assert.ok(await community.hasCommunityAdmin(author));
      assert.ok(await group.hasGroupAdmin(author));
      assert.ok(await org.hasOrganizationAdmin(author));
      await removeAllUsersFromHiddenPublicGroup(db);
      assert.ok(await group.hasGroupUser(author));
    },
  );

  await ctx.test(
    "adding raters uses the post's group and updates membership counts only once",
    async () => {
      const { domain, community, group, post, client, author } =
        await deletionFixture(fixture, "raters");
      const other = await deletionFixture(fixture, "other-raters");
      for (const row of [post, other.post])
        await db.Rating.create({
          ...client,
          post_id: row.id,
          user_id: row.user_id,
          type_index: 0,
          value: 0,
        });
      for (let pass = 0; pass < 2; pass++)
        await addRatingUsersToGroup(db, [String(group.id)]);
      assert.ok(await group.hasGroupUser(author));
      assert.ok(await community.hasCommunityUser(author));
      assert.ok(await domain.hasDomainUser(author));
      assert.equal((await group.reload()).counter_users, 1);
      assert.equal(await other.group.hasGroupUser(other.author), false);
    },
  );

  for (const shared of ["community", "domain"]) {
    await ctx.test(
      "a rating import and a sibling group's first vote can join the same " +
        shared,
      async () => {
        const { domain, community, group, post, client, author } =
          await deletionFixture(fixture, "rater-overlap-" + shared);
        const siblingCommunity =
          shared === "community"
            ? community
            : await db.Community.create({
                ...client,
                domain_id: domain.id,
                name: "Sibling",
                hostname: "rater-sibling",
                access: 0,
              });
        const sibling = await db.Group.create({
          name: "Another group",
          access: 0,
          community_id: siblingCommunity.id,
        });
        const users = [author.id, fixture.user.id];
        await db.Rating.bulkCreate(
          users.map((user_id) => ({
            ...client,
            post_id: post.id,
            user_id,
            type_index: 0,
            value: 1,
          })),
        );
        // The first rater holds the parent counters. Start a vote for
        // the other rater and wait until PostgreSQL confirms contention.
        let vote: Promise<void> | undefined;
        const memberships = db.sequelize.model("DomainUser");
        const hook = "joinSiblingOnFirstRater";
        memberships.addHook(
          "afterCreate",
          hook,
          async (membership, options) => {
            if (vote) return;
            assert.ok(options.transaction);
            // This hook runs just before the domain increment. Hold the
            // same row lock the increment is about to take.
            if (shared === "domain")
              await db.Domain.findByPk(domain.id, {
                lock: options.transaction.LOCK.NO_KEY_UPDATE,
                transaction: options.transaction,
              });
            const id = users.find((id) => id !== membership.get("UserId"));
            assert.ok(id);
            vote = completed((done) =>
              db.Group.addUserToGroupIfNeeded(
                sibling.id,
                { user: { id }, ypDomain: domain },
                done,
              ),
            );
            await waitForBlock(db, options.transaction, vote);
          },
        );
        try {
          assert.equal(await addRatingUsersToGroup(db, [String(group.id)]), 2);
          assert.ok(vote);
        } finally {
          memberships.removeHook("afterCreate", hook);
          await vote;
        }
        for (const userId of users) {
          assert.ok(await group.hasGroupUser(userId));
          assert.ok(await community.hasCommunityUser(userId));
          assert.ok(await domain.hasDomainUser(userId));
        }
        for (const row of [group, community, domain])
          assert.equal((await row.reload()).counter_users, 2);
        assert.equal((await sibling.reload()).counter_users, 1);
      },
    );
  }

  await ctx.test(
    "configuration commands validate IDs and preserve unrelated settings",
    async () => {
      const { domain, group, author } = await deletionFixture(
        fixture,
        "settings",
      );
      const id = String(domain.id);
      await domain.update({
        configuration: { preloadCssUrl: "example" },
        secret_api_keys: { google: { client_id: "keep" } },
      });
      await assert.rejects(setUseNewVersion(db, [id, "off"]), /true or false/);
      await setUseNewVersion(db, [id, "false"]);
      await assert.rejects(
        addOidcToDomain(db, [id, "client"]),
        /Missing client secret/,
      );
      await addOidcToDomain(db, [
        id,
        "client",
        "test-secret",
        "issuer",
        "authorize",
        "token",
        "info",
        "logout",
      ]);
      await domain.reload();
      assert.equal(domain.configuration?.preloadCssUrl, "example");
      assert.equal(domain.configuration?.useNewVersion, false);
      assert.equal(domain.secret_api_keys?.google?.client_id, "keep");
      assert.equal(domain.secret_api_keys?.oidc?.client_id, "client");
      const pair = ["44", String(group.id)];
      await assert.rejects(
        setEarlQuestionIdOnGroup(db, pair),
        /no All Our Ideas/,
      );
      await group.update({
        configuration: {
          allOurIdeas: { earl: { active: true, question_id: 2 } },
        },
      });
      await setEarlQuestionIdOnGroup(db, pair);
      assert.equal(
        (await group.reload()).configuration?.allOurIdeas?.earl?.question_id,
        44,
      );
      await author.update({ ssn: "sample-test-id" });
      await unlinkSsn(db, ["sample-test-id"]);
      assert.equal((await author.reload()).ssn, null);
      await assert.rejects(unlinkSsn(db, ["sample-test-id"]), /exactly one/);
    },
  );
}
