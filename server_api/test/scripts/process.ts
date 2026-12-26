import assert from "node:assert/strict";
import type { WorkerFixture } from "../workers/index.js";
import { deletionFixture } from "../workers/deletion.js";

import { execFile } from "node:child_process";
import { promisify } from "node:util";

export async function checkProcessCommands(fixture: WorkerFixture) {
  const { ctx, db } = fixture;
  await ctx.test(
    "the CLI handles entry points, reports, failure exits and repeat schema setup",
    async () => {
      const { post } = await deletionFixture(fixture, "commands");
      const database = process.env.YP_TEST_DATABASE_NAME;
      assert.ok(database?.endsWith("_test"));
      const env = {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        WINSTON_LOG_LEVEL: "none",
        DB_POOL_MIN: "0",
        AWS_EC2_METADATA_DISABLED: "true",
        YP_DEV_DATABASE_NAME: database,
        YP_DEV_DATABASE_HOST: process.env.YP_TEST_DATABASE_HOST ?? "127.0.0.1",
        YP_DEV_DATABASE_PORT: process.env.YP_TEST_DATABASE_PORT ?? "5432",
        YP_DEV_DATABASE_USERNAME: process.env.YP_TEST_DATABASE_USERNAME,
        YP_DEV_DATABASE_PASSWORD: process.env.YP_TEST_DATABASE_PASSWORD,
        REDIS_URL: process.env.YP_TEST_REDIS_URL,
      };
      const run = (name: string, ...args: string[]) =>
        promisify(execFile)(
          process.execPath,
          ["--import", "tsx", "src/scripts/" + name + ".ts", ...args],
          { env, timeout: 30000 },
        );
      await run("database/sync_database");
      await run("changeOfficalStatus", String(post.id), "6");
      assert.equal((await post.reload()).official_status, 6);
      const { stdout } = await run("showStatuses");
      const rows: { id: number; official_status: number }[] =
        JSON.parse(stdout);
      assert.equal(rows.find((row) => row.id === post.id)?.official_status, 6);
      await assert.rejects(
        run("changeOfficalStatus", String(post.id), "6bad"),
        { code: 1 },
      );
      const fields = await db.sequelize
        .getQueryInterface()
        .describeTable("posts");
      assert.ok(fields.PostText);
    },
  );
}
