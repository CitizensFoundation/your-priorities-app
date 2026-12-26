import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { clearUsersForCommunitiesFromUrl } from "../../src/scripts/cloning/clearUsersForCommunitiesFromUrl.js";
import { copyCommunityConfigAndTranslationsFromURL } from "../../src/scripts/cloning/copyCommunityConfigAndTranslationsFromURL.js";
import { copyGroupConfigAndTranslationsFromURL } from "../../src/scripts/cloning/copyGroupConfigAndTranslationsFromURL.js";
import { copyPostVideosFromURL } from "../../src/scripts/cloning/copyPostVideosFromURL.js";
import { setAdminsFromURL } from "../../src/scripts/cloning/setAdminsFromURL.js";
import { setExternalIdsFromURL } from "../../src/scripts/cloning/setExternalIdsFromURL.js";
import { recountCommunitesFromUrl } from "../../src/scripts/recountCommunitesFromUrl.js";
import { setLanguageOnGroupCommunitesFromUrl } from "../../src/scripts/setLanguageOnGroupCommunitesFromUrl.js";

import { translationKey } from "../../src/services/models/translation/keys.js";
import { inputFile } from "./input.js";

export async function checkBatchCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  const actor = String(user.id),
    base = "https://example.invalid/";
  await ctx.test(
    "CSV administration validates quoted input, checks admin access and rolls back earlier rows",
    async (t) => {
      const { community, group, author } = await deletionFixture(
        fixture,
        "batch",
      );
      const other = await deletionFixture(fixture, "batch-other");
      await community.addCommunityAdmin(user);
      await community.addCommunityUser(author);
      await community.update({
        configuration: { projectId: 71 },
        counter_users: 42,
      });
      const id = community.id;
      const malformed = await inputFile(
        t,
        `id,external\n${id},ok\n${id},too,many\n`,
      );
      await assert.rejects(
        setExternalIdsFromURL(db, [actor, malformed, base]),
        /CSV/,
      );
      const denied = await inputFile(
        t,
        `id,external\n${id},ok\n${other.community.id},forbidden\n`,
      );
      await assert.rejects(
        setExternalIdsFromURL(db, [actor, denied, base]),
        /administrator required/,
      );
      assert.equal(
        (await community.reload()).configuration?.externalId,
        undefined,
      );
      const file = await inputFile(
        t,
        `\ufeffid,external\r\n${id},"One, two"\r\n`,
      );
      assert.deepEqual(await setExternalIdsFromURL(db, [actor, file, base]), [
        base + "community/" + id,
      ]);
      assert.deepEqual((await community.reload()).configuration, {
        projectId: 71,
        externalId: "One, two",
      });
      const email = "batch@example.invalid";
      await author.update({ email });
      const admins = await inputFile(
        t,
        `id,email\n${id},${email}\n${id},${email}\n`,
      );
      await setAdminsFromURL(db, [actor, admins, base]);
      assert.ok(await community.hasCommunityAdmin(author));
      assert.ok(await group.hasGroupAdmin(author));
      const ids = await inputFile(t, `id\n${id}\n`);
      await clearUsersForCommunitiesFromUrl(db, [actor, "clear", ids, base]);
      assert.equal((await community.reload()).counter_users, 1);
      assert.ok(await community.hasCommunityUser(author));
      assert.deepEqual(
        await setLanguageOnGroupCommunitesFromUrl(db, [ids, "fr", base]),
        [base + "group/" + group.id],
      );
      assert.equal((await group.reload()).language, "fr");
      assert.notEqual((await other.group.reload()).language, "fr");
      assert.deepEqual(await recountCommunitesFromUrl(db, [ids, base]), [
        base + "community/" + id,
      ]);
      assert.equal((await community.reload()).counter_posts, 1);
    },
  );
  await ctx.test(
    "copying configuration and videos requires both scopes and retains unrelated settings",
    async (t) => {
      const a = await deletionFixture(fixture, "batch-copy-a"),
        b = await deletionFixture(fixture, "batch-copy-b");
      const pair = (src: number, dst: number) =>
        inputFile(t, `from,to\n${src},${dst}`);
      const groups = await pair(a.group.id, b.group.id),
        communities = await pair(a.community.id, b.community.id),
        posts = await pair(a.post.id, b.post.id);
      await a.community.addCommunityAdmin(user);
      await b.community.addCommunityAdmin(user);
      await a.group.addGroupAdmin(user);
      await a.community.update({
        configuration: { themeOverrideColorPrimary: "#abcdef", projectId: 5 },
      });
      await b.community.update({ configuration: { projectId: 2 } });
      await copyCommunityConfigAndTranslationsFromURL(db, [
        actor,
        "onlyThemeColors",
        communities,
        base,
      ]);
      assert.deepEqual((await b.community.reload()).configuration, {
        themeOverrideColorPrimary: "#abcdef",
        projectId: 2,
      });
      await a.group.update({
        configuration: {
          registrationQuestions: "survey",
          allowOneTimeLoginWithName: true,
        },
      });
      await b.group.update({
        configuration: { allowOneTimeLoginWithName: false },
      });
      const key = (id: number) =>
        translationKey("GroupRegQuestions", id, "zh-TW", "survey");
      await db.AcTranslationCache.create({
        index_key: key(a.group.id),
        content: "translated",
      });
      const video = await db.Video.create({
        ...a.client,
        user_id: user.id,
        meta: { fileKey: "clip.mp4" },
      });
      await a.post.addPostVideo(video);
      await assert.rejects(
        copyPostVideosFromURL(db, [actor, posts, base]),
        /administrator required/,
      );
      await b.group.addGroupAdmin(user);
      await copyGroupConfigAndTranslationsFromURL(db, [
        actor,
        "onlyRegistrationQuestions",
        groups,
        base,
      ]);
      assert.deepEqual((await b.group.reload()).configuration, {
        registrationQuestions: "survey",
        allowOneTimeLoginWithName: false,
      });
      assert.equal(
        await db.AcTranslationCache.count({
          where: { index_key: key(b.group.id) },
        }),
        1,
      );
      await copyGroupConfigAndTranslationsFromURL(db, [
        actor,
        "onlyRegistrationQuestionsAndOneTimeLogin",
        groups,
        base,
      ]);
      assert.equal(
        (await b.group.reload()).configuration?.allowOneTimeLoginWithName,
        true,
      );
      assert.equal(
        await db.AcTranslationCache.count({
          where: { index_key: key(b.group.id) },
        }),
        1,
      );
      await copyPostVideosFromURL(db, [actor, posts, base]);
      assert.equal((await b.post.reload()).cover_media_type, "video");
      assert.ok(await b.post.hasPostVideo(video));
    },
  );
}
