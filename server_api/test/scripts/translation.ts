import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { overlap } from "../workers/overlap.js";
import { deletionFixture } from "../workers/deletion.js";

import { inputFile } from "./input.js";
import { translationKey } from "../../src/services/models/translation/keys.js";
import { clearLanguage } from "../../src/services/scripts/translation_clear_language.js";
import { deleteTranslation } from "../../src/services/scripts/translation_delete.js";
import { replaceTranslationText } from "../../src/services/scripts/translation_replace_text_from_url.js";
import { updateTranslation } from "../../src/services/scripts/translation_update.js";
import { listTranslations } from "../../src/services/scripts/translations_list.js";

export async function checkTranslationCommands(fixture: WorkerFixture) {
  const { db, ctx } = fixture;
  for (const transfer of ["post", "group"] as const) {
    await ctx.test(
      "translation replacement waits on a discussion before its parents and excludes a transferred " +
        transfer,
      async (t) => {
        const { group, post, community } = await deletionFixture(
          fixture,
          "translation-lock-" + transfer,
        );
        const other = await deletionFixture(
          fixture,
          "translation-destination-" + transfer,
        );
        const original = "before";
        const cache = (type: string, id: number, text: string) =>
          db.AcTranslationCache.create({
            index_key: translationKey(type, id, "is", text),
            content: original,
          });
        const title = await cache("postName", post.id, post.name);
        const heading = await cache("groupName", group.id, group.name);
        const label = await cache(
          "communityName",
          community.id,
          community.name,
        );
        const file = await inputFile(t, "before,after\n");
        await overlap(
          db,
          (transaction) =>
            db.Post.findByPk(post.id, {
              transaction,
              lock: transaction.LOCK.UPDATE,
            }),
          () => replaceTranslationText(db, [String(community.id), "is", file]),
          async (transaction) => {
            await db.sequelize.query("SET LOCAL lock_timeout = '750ms'", {
              transaction,
            });
            const lock = { transaction, lock: transaction.LOCK.NO_KEY_UPDATE };
            await db.Group.findByPk(group.id, lock);
            await db.Community.findByPk(community.id, lock);
            if (transfer === "post")
              await post.update({ group_id: other.group.id }, { transaction });
            else
              await group.update(
                { community_id: other.community.id },
                { transaction },
              );
          },
        );
        assert.equal((await title.reload()).content, original);
        assert.equal(
          (await heading.reload()).content,
          transfer === "group" ? original : "after",
        );
        assert.equal((await label.reload()).content, "after");
      },
    );
  }

  await ctx.test(
    "translation replacement includes a discussion that arrived before group locking",
    async (t) => {
      const { community, group } = await deletionFixture(
        fixture,
        "translation-incoming",
      );
      const { post } = await deletionFixture(fixture, "translation-old-owner");
      const title = await db.AcTranslationCache.create({
        index_key: translationKey("postName", post.id, "is", post.name),
        content: "before",
      });
      const file = await inputFile(t, "before,after\n");
      await overlap(
        db,
        (transaction) =>
          db.Group.findByPk(group.id, {
            transaction,
            lock: transaction.LOCK.NO_KEY_UPDATE,
          }),
        () => replaceTranslationText(db, [String(community.id), "is", file]),
        (transaction) => post.update({ group_id: group.id }, { transaction }),
      );
      assert.equal((await title.reload()).content, "after");
    },
  );

  await ctx.test(
    "repeated discussion arrivals leave every cached translation unchanged",
    async (t) => {
      const { group, community, post, client, author } = await deletionFixture(
        fixture,
        "unstable-translations",
      );
      const cached = await db.AcTranslationCache.create({
        index_key: translationKey("postName", post.id, "is", post.name),
        content: "before",
      });
      const file = await inputFile(t, "before,after\n");
      let attempts = 0;
      const hook = "incomingTranslationSource";
      db.Post.addHook("afterFind", hook, async (_, { transaction, lock }) => {
        if (!lock || !transaction) return;
        attempts++;
        await db.Post.create(
          {
            ...client,
            user_id: author.id,
            group_id: group.id,
            status: "published",
            content_type: 0,
            name: "Incoming",
            description: "",
          },
          { transaction },
        );
      });
      try {
        await assert.rejects(
          replaceTranslationText(db, [String(community.id), "is", file]),
          /Retry the command/,
        );
      } finally {
        db.Post.removeHook("afterFind", hook);
      }
      assert.equal(attempts, 3);
      assert.equal((await cached.reload()).content, "before");
      assert.equal(await db.Post.count({ where: { group_id: group.id } }), 1);
    },
  );

  await ctx.test(
    "translation edits target current keys in one community and treat CSV replacements literally",
    async (t) => {
      const { community, post, group, point } = await deletionFixture(
        fixture,
        "edit-translations",
      );
      const other = await deletionFixture(fixture, "edit-other");
      const text = "100% [OLD]. e.g. [OLD].";
      const cache = (index_key: string) =>
        db.AcTranslationCache.create({ index_key, content: text });
      const current = await cache(
        translationKey("postName", post.id, "zh-TW", post.name),
      );
      const stale = await cache(
        translationKey("postName", post.id, "zh-TW", "Old name"),
      );
      const heading = await cache(
        translationKey("groupName", group.id, "zh-TW", group.name),
      );
      const foreign = await cache(
        translationKey("postName", other.post.id, "zh-TW", other.post.name),
      );
      const elsewhere = await cache(
        translationKey("postName", post.id, "en", post.name),
      );
      const file = await inputFile(t, '[OLD].,"new, $&"\n');
      assert.equal(
        await replaceTranslationText(db, [String(community.id), "zh-TW", file]),
        2,
      );
      for (const row of [current, heading])
        assert.equal((await row.reload()).content, "100% new, $& e.g. new, $&");
      for (const row of [stale, foreign, elsewhere])
        assert.equal((await row.reload()).content, text);
      assert.ok(
        (await listTranslations(db, ["% [OLD]."])).some(
          (row) => row.index_key === stale.index_key,
        ),
      );
      assert.equal(
        await updateTranslation(db, [stale.index_key, "replacement"]),
        1,
      );
      assert.equal((await stale.reload()).content, "replacement");
      await deleteTranslation(db, [stale.index_key]);
      assert.equal(await db.AcTranslationCache.findByPk(stale.id), null);
      assert.equal(
        (await current.reload()).content,
        "100% new, $& e.g. new, $&",
      );
      await point.update({ language: "en" });
      await clearLanguage(db, ["point", String(point.id)]);
      assert.equal((await point.reload()).language, null);
      await assert.rejects(
        clearLanguage(db, ["user", String(point.id)]),
        /Unknown/,
      );
    },
  );
}
