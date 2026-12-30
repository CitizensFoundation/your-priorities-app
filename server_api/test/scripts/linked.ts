import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { cloneFromUrlScript } from "../../src/scripts/cloning/cloneFromUrlScript.js";
import { cloneWBFromUrlScriptAndCreateLinks } from "../../src/scripts/cloning/cloneWBFromUrlScriptAndCreateLinks.js";
import { cloneWBFromUrlScriptNoUsersOrPoints } from "../../src/scripts/cloning/cloneWBFromUrlScriptNoUsersOrPoints.js";
import { cloneWBSerbianFromUrlScriptAndCreateLinks } from "../../src/scripts/cloning/cloneWBSerbianFromUrlScriptAndCreateLinks.js";
import { deepCloneSerbianWBFromUrlScriptAndCreateLinks } from "../../src/scripts/cloning/deepCloneSerbianWBFromUrlScriptAndCreateLinks.js";
import { deepCloneWBFromUrlScriptAndCreateLinks } from "../../src/scripts/cloning/deepCloneWBFromUrlScriptAndCreateLinks.js";

import { inputFile } from "./input.js";
import { translationKey } from "../../src/services/models/translation/keys.js";

export async function checkLinkedCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "linked copies keep translations and admin grants atomic across CSV rows",
    async (t) => {
      const a = await deletionFixture(fixture, "batch-template"),
        b = await deletionFixture(fixture, "batch-parent");
      const root = "https://example.invalid";
      const args = [String(b.domain.id), String(user.id)];
      const row = `${a.community.id},${b.community.id},"English, name",Имя,Ат`;
      const input = await inputFile(t, "from,to,en,ru,ky\n" + row);
      const bad = await inputFile(
        t,
        `from,to,en,ru,ky\n${row}\n${a.community.id},${a.community.id},No,No,No`,
      );
      const starting = await db.Community.count();
      await assert.rejects(
        cloneWBFromUrlScriptAndCreateLinks(db, [...args, bad, root]),
        /outside destination/,
      );
      assert.equal(await db.Community.count(), starting);
      assert.equal(
        await db.Group.count({ where: { community_id: b.community.id } }),
        1,
      );
      for (const run of [
        cloneWBFromUrlScriptAndCreateLinks,
        cloneWBFromUrlScriptNoUsersOrPoints,
        deepCloneWBFromUrlScriptAndCreateLinks,
      ]) {
        const [result] = await run(db, [...args, input, root]);
        const id = Number(result.created.split("/").at(-1));
        const copy = await db.Community.findByPk(id, { rejectOnEmpty: true });
        assert.equal(copy.name, "Имя");
        assert.equal(copy.language, "ru");
        assert.equal(
          copy.configuration?.customBackURL,
          "/community/" + b.community.id,
        );
        const link = await db.Group.findOne({
          where: {
            "configuration.actAsLinkToCommunityId": id,
            community_id: b.community.id,
          },
          rejectOnEmpty: true,
        });
        assert.ok(await link.hasGroupAdmin(user));
        const index_key = translationKey("communityName", id, "en", copy.name);
        assert.equal(
          (await db.AcTranslationCache.findOne({ where: { index_key } }))
            ?.content,
          "English, name",
        );
        assert.equal(
          await db.Point.count({ where: { community_id: id } }),
          run === cloneWBFromUrlScriptAndCreateLinks ? 1 : 0,
        );
      }
      const sr = await inputFile(
        t,
        `from,to,sr,en,optional\n${a.community.id},${b.community.id},Име,Name\n${a.community.id},${b.community.id},Друго,Other,unused`,
      );
      const invalid = await inputFile(t, "from,to,sr,en,optional\n1,2,name\n");
      await assert.rejects(
        cloneWBSerbianFromUrlScriptAndCreateLinks(db, [...args, invalid, root]),
        /Expected 4 or 5 CSV columns/,
      );
      for (const run of [
        cloneWBSerbianFromUrlScriptAndCreateLinks,
        deepCloneSerbianWBFromUrlScriptAndCreateLinks,
      ]) {
        const copies = await run(db, [...args, sr, root]);
        assert.equal(copies.length, 2);
        const [result] = copies;
        assert.equal(
          (
            await db.Community.findByPk(
              Number(result.created.split("/").at(-1)),
            )
          )?.language,
          "sr",
        );
      }
      const demo = await inputFile(t, "Town Square\n");
      const ids = [String(a.community.id), String(b.domain.id), demo];
      assert.deepEqual(await cloneFromUrlScript(db, ids), [
        "https://demo-no-planet-b-town-square." + b.domain.domain_name,
      ]);
      await assert.rejects(cloneFromUrlScript(db, ids), /already exists/);
    },
  );
}
