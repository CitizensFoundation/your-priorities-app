import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { checkContentCopy } from "./copyContent.js";

export async function checkCopies(fixture: HttpFixture) {
  const { db, ctx, user, request } = fixture;
  await ctx.test(
    "group and community clone routes keep admins and separate page IDs, users and login lists",
    async () => {
      const { group, community, author, domain } = await deletionFixture(
        fixture,
        "template",
      );
      const other = await deletionFixture(fixture, "clone-target");
      await group.addGroupAdmin(user);
      await group.addGroupUser(author);
      await community.addCommunityAdmin(user);
      await community.addCommunityUser(author);
      const list = await db.GeneralDataStore.create({
        data: { ssns: ["example"] },
      });
      const page = await db.Page.create({
        community_id: community.id,
        title: { en: "Home" },
        content: { en: "Welcome" },
      });
      const groupPage = await db.Page.create({
        group_id: group.id,
        title: { en: "Group" },
        content: { en: "Welcome" },
      });
      await community.update({
        configuration: {
          ssnLoginListDataId: list.id,
          welcomePageId: page.id,
          useAsTemplate: true,
        },
        data: { lastFraudScanResults: [{ collectionType: "group", count: 4 }] },
      });
      await group.update({ configuration: { welcomePageId: groupPage.id } });
      const base = `/groups/${group.id}/clone`;
      const move = base + "ToCommunity/" + other.community.id;
      assert.equal((await request(base, "POST", {}, false)).status, 401);
      assert.equal((await request(move, "POST")).status, 401);
      await other.community.addCommunityAdmin(user);
      for (const [path, expected] of [
        [move, other.community],
        [base, community],
      ] as const) {
        const response = await request(path, "POST");
        assert.equal(response.status, 200);
        const target = await db.Group.findByPk(
          ((await response.json()) as { id: number }).id,
        );
        assert.ok(target);
        assert.equal(target.community_id, expected.id);
        assert.equal(await target.hasGroupAdmin(user), true);
        assert.equal(await target.hasGroupUser(author), false);
        assert.equal(await target.countPosts(), 0);
        const welcome = target.configuration?.welcomePageId;
        assert.ok(welcome && welcome !== groupPage.id);
        assert.equal((await db.Page.findByPk(welcome))?.group_id, target.id);
      }
      const response = await request(
        `/communities/${community.id}/clone`,
        "POST",
      );
      assert.equal(response.status, 200);
      const target = await db.Community.findByPk(
        ((await response.json()) as { id: number }).id,
      );
      assert.ok(target);
      assert.equal(target.domain_id, domain.id);
      assert.equal(target.configuration?.useAsTemplate, false);
      assert.equal(target.data?.lastFraudScanResults, undefined);
      assert.equal(target.counter_groups, 2);
      assert.equal(target.counter_posts, 0);
      assert.equal(await target.hasCommunityAdmin(user), true);
      assert.equal(await target.hasCommunityUser(author), false);
      const newList = target.configuration?.ssnLoginListDataId;
      assert.ok(newList && newList !== list.id);
      assert.deepEqual(
        (await db.GeneralDataStore.findByPk(newList))?.data?.ssns,
        [],
      );
      assert.deepEqual((await list.reload()).data?.ssns, ["example"]);
      const welcome = target.configuration?.welcomePageId;
      assert.ok(welcome && welcome !== page.id);
      assert.equal((await db.Page.findByPk(welcome))?.community_id, target.id);
      assert.equal(
        (await community.reload()).configuration?.welcomePageId,
        page.id,
      );
    },
  );

  await ctx.test(
    "deep copies follow cyclic community links only once and reconnect the back link",
    async () => {
      const { deepCopyCommunityOnlyStructureWithAdminsAndPosts } =
        await import("../../src/utils/copy_utils.js");
      const root = await deletionFixture(fixture, "copy-root");
      const child = await deletionFixture(fixture, "copy-child");
      await root.group.update({
        configuration: { actAsLinkToCommunityId: child.community.id },
      });
      await child.group.update({
        configuration: { actAsLinkToCommunityId: root.community.id },
      });
      const count = await db.Community.count();
      const target = await deepCopyCommunityOnlyStructureWithAdminsAndPosts(
        root.community.id,
        root.domain.id,
      );
      assert.equal(await db.Community.count(), count + 2);
      const link = await db.Group.findByPk(
        target.groupMapping.get(root.group.id),
      );
      const id = link?.configuration?.actAsLinkToCommunityId;
      assert.ok(id && id !== child.community.id);
      const linked = await db.Community.findByPk(id);
      assert.ok(linked);
      assert.equal(linked.domain_id, root.domain.id);
      assert.equal(
        linked.configuration?.customBackURL,
        "/community/" + target.id,
      );
      assert.equal(linked.configuration?.customBackName, target.name);
      const [back] = await linked.getGroups();
      assert.equal(back.configuration?.actAsLinkToCommunityId, target.id);
      assert.equal(await back.countPosts(), 1);
      assert.equal(await back.countPoints(), 0);
    },
  );

  await ctx.test(
    "cyclic deep copies count only the completed copies at every recursive root",
    async () => {
      const { copyCommunityWithEverything } =
        await import("../../src/utils/copy_utils.js");
      const a = await deletionFixture(fixture, "recursive-copy-root");
      const b = await deletionFixture(fixture, "recursive-copy-child");
      for (const [source, destination] of [
        [a, b],
        [b, a],
      ]) {
        await source.community.update({
          configuration: { recalculateCountersRecursively: true },
        });
        await source.group.addGroupUsers([user, source.author]);
        // Counting even one original group would inflate the copied totals.
        await source.group.update({ counter_posts: 73, counter_points: 81 });
        await db.Group.create({
          name: "Link",
          community_id: source.community.id,
          access: 0,
          configuration: { actAsLinkToCommunityId: destination.community.id },
        });
      }
      const root = await copyCommunityWithEverything(
        a.community.id,
        a.domain.id,
        { deepCopyLinks: true },
      );
      const link = (await root.getGroups()).find(
        (group) => group.configuration?.actAsLinkToCommunityId,
      );
      const linkedId = link?.configuration?.actAsLinkToCommunityId;
      assert.ok(linkedId && linkedId !== b.community.id);
      const linked = await db.Community.findByPk(linkedId, {
        rejectOnEmpty: true,
      });
      for (const row of [root, linked]) {
        assert.partialDeepStrictEqual(row.toJSON(), {
          counter_posts: 2,
          counter_points: 2,
          counter_groups: 2,
          counter_users: 3,
        });
      }
      assert.equal((await a.group.reload()).counter_posts, 73);
      assert.equal((await b.group.reload()).counter_points, 81);
    },
  );
  await checkContentCopy(fixture);
}
