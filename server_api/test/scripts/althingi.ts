import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { updateFromAlthingi } from "../../src/scripts/updateFromAlthingi.js";

export async function checkAlthingiCommands(fixture: WorkerFixture) {
  const { ctx, db, user, jobs } = fixture;
  await ctx.test(
    "Althingi XML mapping, repeat imports and status updates are scoped to the chosen domain",
    async (t) => {
      const { domain, community, group } = await deletionFixture(
        fixture,
        "legislative",
      );
      const other = await deletionFixture(fixture, "legislative-other");
      const args = [
        "160",
        String(domain.id),
        String(user.id),
        "3=" + group.id,
        "activityEnabled",
      ];
      let status = "";
      let href = "http://www.althingi.is/issue-42.xml";
      let calls = 0;
      t.mock.method(globalThis, "fetch", async (url: string) => {
        assert.ok(url.startsWith("https://www.althingi.is/"));
        calls++;
        if (url.includes("thingmalalisti"))
          return new Response(`<málaskrá>
 <mál málsnúmer="12"><málstegund><heiti>Fyrirspurn</heiti></málstegund></mál>
 <mál málsnúmer="42"><málsheiti>FJÁRLÖG</málsheiti><xml>${href}</xml><html>/issue-42</html><málstegund><heiti>Frumvarp</heiti></málstegund></mál>
 </málaskrá>`);
        return new Response(`<þingmál>
 <mál><staðamáls>${status}</staðamáls></mál>
 <efnisflokkar>
 <yfirflokkur><heiti>Atvinnuvegir</heiti></yfirflokkur>
 <yfirflokkur><heiti>Hagstjórn</heiti><efnisflokkur><heiti>Fjármál</heiti></efnisflokkur></yfirflokkur>
 </efnisflokkar>
 <atkvæðagreiðslur><atkvæðagreiðsla><tegund>Till.</tegund><samantekt><afgreiðsla>samþykkt</afgreiðsla></samantekt></atkvæðagreiðsla></atkvæðagreiðslur>
 </þingmál>`);
      });
      const before = jobs.length;
      const outcomes = await Promise.all([
        updateFromAlthingi(db, args),
        updateFromAlthingi(db, args),
      ]);
      assert.equal(outcomes[0].created + outcomes[1].created, 1);
      assert.equal(outcomes[0].unchanged + outcomes[1].unchanged, 1);
      assert.equal(calls, 4);
      const post = await db.Post.findOne({
        where: { name: "Fjárlög", group_id: group.id },
        rejectOnEmpty: true,
      });
      assert.equal(post.official_status, 2);
      assert.equal(post.public_data?.law_issue?.issueId, "42");
      assert.equal(
        await db.PostRevision.count({ where: { post_id: post.id } }),
        1,
      );
      for (const row of [domain, community, group])
        assert.equal((await row.reload()).counter_posts, 1);
      assert.equal(jobs.length, before + 1);
      status = "Fellt";
      assert.equal((await updateFromAlthingi(db, args)).updated, 1);
      assert.equal((await post.reload()).official_status, -2);
      assert.equal(jobs.length, before + 1);
      await assert.rejects(
        updateFromAlthingi(db, [...args.slice(0, 3), "3=" + other.group.id]),
        /outside selected domain/,
      );
      href = "https://outside.invalid/bad.xml";
      await assert.rejects(
        updateFromAlthingi(db, args),
        /Invalid Althingi link/,
      );
    },
  );
}
