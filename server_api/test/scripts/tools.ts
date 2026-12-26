import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";
import { findUnusedClientImports } from "../../src/scripts/findUnusedClientImports.js";
import { importAllLocalesFromLocalFolders } from "../../src/scripts/importAllLocalesFromLocalFolders.js";

import { dirname, join } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { inputFile } from "./input.js";
import { parseCsv } from "./csv.js";
import { communityMapCsv } from "../../src/scripts/mapping/community_map_csv.js";
import { queueCounts } from "../../src/services/scripts/kue_status.js";
import { activeJobs } from "../../src/services/scripts/kue_watch_stuck_jobs.js";
import { jobNames } from "../../src/services/workers/registry.js";

export async function checkToolsCommands(fixture: WorkerFixture) {
  const { ctx, db, user } = fixture;
  await ctx.test(
    "a failed locale validation leaves existing files intact and import scans skip demos",
    async (t) => {
      const root = dirname(await inputFile(t, ""));
      const folder = join(root, "clientApp");
      const target = join(root, "webApps/client/locales/de");
      await mkdir(folder);
      await mkdir(target, { recursive: true });
      const file = join(target, "translation.json");
      await writeFile(file, '{"old":1}');
      await writeFile(join(folder, "client-app_de.json"), '{"new":2}');
      await writeFile(join(folder, "client-app_en.json"), "{");
      await assert.rejects(importAllLocalesFromLocalFolders([root, root]));
      assert.equal(await readFile(file, "utf8"), '{"old":1}');
      await writeFile(join(folder, "client-app_en.json"), "{}");
      assert.equal(await importAllLocalesFromLocalFolders([root, root]), 2);
      assert.equal(await readFile(file, "utf8"), '{"new":2}');
      const page = join(root, "example.html");
      const markup =
        '<link rel="import" href="used-element.html"><link rel="import" href="unused-element.html"><used-element></used-element>';
      await writeFile(page, markup);
      await mkdir(join(root, "demo"));
      await writeFile(join(root, "demo", "ignored.html"), markup);
      assert.deepEqual(await findUnusedClientImports([root]), [
        { file: page, href: "unused-element.html" },
      ]);
    },
  );
  await ctx.test(
    "community map handles links in both directions without duplicating content",
    async () => {
      const a = await deletionFixture(fixture, "map-one"),
        b = await deletionFixture(fixture, "map-two");
      for (const [source, target] of [
        [a, b],
        [b, a],
      ])
        await db.Group.create({
          name: "link",
          user_id: user.id,
          access: 0,
          community_id: source.community.id,
          configuration: { actAsLinkToCommunityId: target.community.id },
        });
      const rows = parseCsv(
        await communityMapCsv(db, [String(a.community.id)]),
      );
      assert.deepEqual(
        rows.slice(1).map((row) => row[1]),
        ["map-one", "map-two", "map-one", "map-two"],
      );
    },
  );
  await ctx.test(
    "queue snapshots use all registered BullMQ names without exposing work data",
    { timeout: 15000 },
    async () => {
      const redis = process.env.YP_TEST_REDIS_URL;
      assert.ok(redis);
      const { YpQueue, queueOptions } =
        await import("../../src/services/workers/queue.js");
      const queue = new YpQueue(
        queueOptions({ REDIS_URL: redis, MAIN_QUEUE_NAME: randomUUID() }),
      );
      const started = Promise.withResolvers<void>(),
        finish = Promise.withResolvers<void>();
      try {
        await queue.enqueue("process-activity", { id: 2147483620 }, "low");
        const pending = await queueCounts(queue);
        assert.deepEqual(
          pending.map((row) => row.name),
          jobNames,
        );
        assert.equal(
          pending.find((row) => row.name === "process-activity")?.prioritized,
          1,
        );
        queue.process("process-activity", 1, async (_job, done) => {
          started.resolve();
          await finish.promise;
          done();
        });
        await started.promise;
        const snapshot = await activeJobs(queue);
        assert.equal(snapshot[0].name, "process-activity");
        assert.equal(snapshot[0].jobs.length, 1);
        assert.ok(!JSON.stringify(snapshot).includes("2147483620"));
      } finally {
        finish.resolve();
        await queue.close();
      }
    },
  );
}
