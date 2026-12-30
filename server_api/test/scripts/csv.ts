import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { exportAllStatusChanges } from "../../src/scripts/exportAllStatusChanges.js";
import { exportEndorsementsForCommunity } from "../../src/scripts/exportEndorsementsForCommunity.js";
import { exportPointQualitiesForCommunity } from "../../src/scripts/exportPointQualitiesForCommunity.js";
import { exportRatingsForPost } from "../../src/scripts/exportRatingsForPost.js";
import { exportUsersForCommunity } from "../../src/scripts/exportUsersForCommunity.js";
import { exportUsersForDomain } from "../../src/scripts/exportUsersForDomain.js";
import { exportUsersForGroup } from "../../src/scripts/exportUsersForGroup.js";
import { ratingDistribution } from "../../src/scripts/exports/ratingDistribution.js";
import { whoEndorsedWhatByCommunity } from "../../src/scripts/exports/whoEndorsedWhatByCommunity.js";
import { simpleExportForGroupsForCommunity } from "../../src/scripts/simpleExportForGroupsForCommunity.js";
import { simpleExportForPointsForCommunity } from "../../src/scripts/simpleExportForPointsForCommunity.js";
import { simpleExportForPostsForCommunity } from "../../src/scripts/simpleExportForPostsForCommunity.js";

import { readFile } from "node:fs/promises";
import { parse } from "csv-parse/sync";
import { inputFile } from "./input.js";

export function parseCsv(text: string): string[][] {
  return parse(text, { relax_column_count: true });
}
export async function checkCsvCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "operator CSV exports preserve literal user content, voting relationships and membership scope",
    async (t) => {
      const { domain, community, group, author, post, point, client } =
        await deletionFixture(fixture, "command-csv");
      const id = String(community.id);
      const foreign = await deletionFixture(fixture, "command-csv-foreign");
      await post.update({
        name: 'He said "yes", twice',
        description: "=foo\nbar",
      });
      const name = "Member, Unit",
        email = "report@example.invalid";
      await author.update({
        name,
        email,
        profile_data: {
          trackingParameters: { externalUserId: "external,1", state: "NY" },
        },
      });
      await group.update({ objectives: "Two\nlines" });
      await domain.addDomainUser(author);
      await community.addCommunityUser(author);
      await group.addGroupUser(author);
      const file = await inputFile(t, "");
      const read = async () => parseCsv(await readFile(file, "utf8"));
      assert.equal(await simpleExportForGroupsForCommunity(db, [id, file]), 1);
      assert.deepEqual((await read())[1], [
        String(group.id),
        String(user.id),
        group.name,
        "Two\nlines",
      ]);
      assert.equal(await simpleExportForPostsForCommunity(db, [id, file]), 1);
      assert.deepEqual((await read())[1].slice(3), [
        post.name,
        "'=foo\nbar",
        "1",
        "0",
        "external,1",
        "NY",
      ]);
      assert.equal(await simpleExportForPointsForCommunity(db, [id, file]), 1);
      assert.deepEqual((await read())[1].slice(0, 6), [
        String(group.id),
        String(post.id),
        String(point.id),
        "for",
        String(user.id),
        point.content,
      ]);
      assert.equal(await exportEndorsementsForCommunity(db, [id, file]), 1);
      assert.deepEqual((await read())[2], [
        String(author.id),
        "external,1",
        "NY",
        String(group.id),
        String(post.id),
        "for",
      ]);
      assert.equal(await exportPointQualitiesForCommunity(db, [id, file]), 1);
      assert.deepEqual((await read())[2].slice(-3), [
        String(post.id),
        String(point.id),
        "against",
      ]);
      assert.deepEqual(
        parseCsv(await whoEndorsedWhatByCommunity(db, [id]))[1],
        ["1", email, name, String(post.id), post.name, group.name],
      );
      assert.deepEqual(parseCsv(await exportUsersForCommunity(db, [id]))[1], [
        email,
        name,
      ]);
      assert.deepEqual(
        parseCsv(await exportUsersForGroup(db, [String(group.id)]))[1],
        [email, name],
      );
      assert.deepEqual(
        parseCsv(await exportUsersForDomain(db, [String(domain.id)]))[1],
        [email, name, ""],
      );
      const rate = (post_id: number, value: number, type_index: number) =>
        db.Rating.create({
          ...client,
          post_id,
          value,
          type_index,
          user_id: user.id,
        });
      await rate(post.id, 0, 0);
      await rate(post.id, 3, 1);
      await rate(foreign.post.id, 3, 0);
      assert.deepEqual(
        parseCsv(await exportRatingsForPost(db, [String(post.id)]))
          .slice(1)
          .map((row) => row[3]),
        ["0", "3"],
      );
      assert.deepEqual(parseCsv(await ratingDistribution(db, [id])).slice(2), [
        ["1+", "0"],
        ["2+", "0"],
        ["3+", "1"],
        ["4+", "0"],
      ]);
      const change = (post_id: number, content: string) =>
        db.PostStatusChange.create({
          ...client,
          post_id,
          content,
          status: "published",
        });
      await change(post.id, "local change");
      await change(foreign.post.id, "foreign change");
      const statuses = await exportAllStatusChanges(db, [String(domain.id)]);
      assert.match(statuses, /local change/);
      assert.doesNotMatch(statuses, /foreign change/);
    },
  );
}
