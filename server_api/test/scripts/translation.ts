import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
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
