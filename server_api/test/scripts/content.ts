import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { exportPostsDataSetForDomain } from "../../src/scripts/exportPostsDataSetForDomain.js";
import { exportPostsForGroup } from "../../src/scripts/exportPostsForGroup.js";
import { exportUserEndorsementsWithUserAnalysis } from "../../src/scripts/exportUserEndorsementsWithUserAnalysis.js";
import { exportGalleryData } from "../../src/scripts/gallery/exportGalleryData.js";
import { export3Ddata } from "../../src/scripts/landUseGame/export3Ddata.js";

import { inputFile } from "./input.js";
import { parseCsv } from "./csv.js";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function checkContentCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "group exports preserve zero coordinates, current comments and private survey values except password fields",
    async (t) => {
      const { domain, community, group, author, post, point, client } =
        await deletionFixture(fixture, "export-content");
      const other = await deletionFixture(fixture, "exclude-private");
      const file = await inputFile(t, "");
      const folder = join(dirname(file), "domain");
      const read = async () => parseCsv(await readFile(file, "utf8"));
      const gid = String(group.id);
      await other.group.update({
        community_id: community.id,
        access: db.Group.ACCESS_SECRET,
      });
      await other.post.update({ name: "Not public" });
      await group.update({
        configuration: {
          registrationQuestionsJson: [
            { type: "textField", text: "Region" },
            { type: "password", text: "Secret" },
          ],
        },
      });
      await author.update({
        private_profile_data: {
          registration_answers: [{ Region: 0 }, { Secret: "omit this" }],
        },
      });
      await post.update({
        name: 'Letter, "A"',
        location: { latitude: 0, longitude: -25 },
        language: "zh-TW",
        public_data: { galleryMetaData: { Upphafsar: "2022" } },
      });
      await db.PointRevision.create({
        ...client,
        user_id: user.id,
        point_id: point.id,
        content: "Latest\ncomment",
        value: 1,
        status: "published",
      });
      assert.equal(
        await exportPostsForGroup(db, [gid, "https://example.invalid/", file]),
        1,
      );
      const [labels, row] = await read();
      assert.equal(row.length, labels.length);
      assert.equal(row[4], post.name);
      assert.equal(row[6], "https://example.invalid/post/" + post.id);
      assert.deepEqual(row.slice(8, 10), ["0", "-25"]);
      assert.equal(row[13], "Latest\ncomment");
      assert.equal(
        await exportUserEndorsementsWithUserAnalysis(db, [gid, file]),
        1,
      );
      const [, header, vote] = await read();
      assert.equal(vote[header.indexOf("Region")], "0");
      assert.equal(header.includes("Secret"), false);
      assert.equal(vote.includes("omit this"), false);
      assert.equal(await exportGalleryData(db, [gid, file]), 1);
      assert.equal((await read())[2].at(-1), "2022");
      assert.equal(
        await exportPostsDataSetForDomain(db, [String(domain.id), folder]),
        1,
      );
      const summary = await readFile(
        join(folder, "all", "all_posts.txt"),
        "utf8",
      );
      assert.ok(summary.includes(post.name));
      assert.ok(!summary.includes("Not public"));
      assert.equal(
        await readFile(
          join(folder, "points_for", post.id + "_post_points_for_zh-TW.txt"),
          "utf8",
        ),
        "Latest\ncomment",
      );
    },
  );
  await ctx.test(
    "land-use exports read only local parent points and comments belonging to the group",
    async (t) => {
      const { group, post, point, client } = await deletionFixture(
        fixture,
        "export-tiles",
      );
      const other = await deletionFixture(fixture, "export-tiles-other");
      const file = await inputFile(t, "");
      const tiles = (pointId: number) =>
        post.update({
          data: {
            publicPrivateData: [
              { rectangleIndex: 0, landUseType: "housing", pointId },
              { rectangleIndex: 1, landUseType: "park" },
            ],
          },
        });
      await tiles(point.id);
      await db.Point.create({
        ...client,
        user_id: user.id,
        group_id: group.id,
        post_id: post.id,
        parent_point_id: point.id,
        content: 'A "reply"',
        value: 0,
        status: "published",
      });
      assert.equal(await export3Ddata(db, [String(group.id), file]), 3);
      const rows = parseCsv(await readFile(file, "utf8"));
      assert.deepEqual(
        rows.slice(1).map((row) => row[5]),
        [point.content, 'A "reply"', ""],
      );
      assert.equal(rows[1][0], "0");
      await tiles(other.point.id);
      await assert.rejects(
        export3Ddata(db, [String(group.id), file]),
        /outside selected group/,
      );
    },
  );
}
