import type { ModelRegistry } from "../models/types.js";
import { getCommonWhereOptions } from "../services/engine/news_feeds/news_feeds_utils.js";
import { notificationPage } from "../services/controllers/notifications/page.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Op } from "sequelize";

const sourceRoot = path.resolve(import.meta.dirname, "..");
const thisFile = path.resolve(import.meta.filename);
const sourceExtensions = new Set([".js", ".cjs", ".ts", ".cts"]);
const legacyOperatorPattern =
  /["']?\$(?:gt|gte|lt|lte|in|and|or|eq|ne|is|not|between|notBetween|like|contains|any)["']?\s*:/g;

const collectSourceFiles = (directory: string): string[] =>
  fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      return collectSourceFiles(entryPath);
    }

    if (
      entryPath === thisFile ||
      entryPath.endsWith(".d.ts") ||
      !sourceExtensions.has(path.extname(entry.name))
    ) {
      return [];
    }

    return [entryPath];
  });

test("source uses symbol-based Sequelize operators", () => {
  const violations = [];

  for (const sourceFile of collectSourceFiles(sourceRoot)) {
    const source = fs.readFileSync(sourceFile, "utf8");
    const relativePath = path.relative(sourceRoot, sourceFile);

    legacyOperatorPattern.lastIndex = 0;
    if (legacyOperatorPattern.test(source)) {
      violations.push(`${relativePath}: contains a legacy string operator`);
    }

    if (source.includes("operatorsAliases")) {
      violations.push(`${relativePath}: configures operatorsAliases`);
    }
  }

  assert.deepEqual(violations, []);
});

test("news-feed query composition preserves Sequelize symbols", () => {
  const beforeDate = new Date("2025-01-01T00:00:00.000Z");
  const beforeFilter = new Date("2024-01-01T00:00:00.000Z");
  const where = getCommonWhereOptions({
    dateColumn: "created_at",
    beforeDate,
    beforeFilter,
  });

  assert.deepEqual(where, {
    status: "active",
    deleted: false,
    [Op.and]: [
      { created_at: { [Op.lt]: beforeDate } },
      { created_at: { [Op.lt]: beforeFilter } },
    ],
  });
});

test("notification pagination preserves date operator symbols", async () => {
  const firstQueryWhere: unknown[] = [];
  let findAllCallCount = 0;
  const models = {
    AcNotification: {
      findAll(options: { where: unknown }) {
        const isFirstQuery = findAllCallCount++ % 2 === 0;
        if (isFirstQuery) {
          firstQueryWhere.push(options.where);
          return Promise.resolve([{ id: 11 }]);
        }

        return Promise.resolve([
          { id: 11, created_at: new Date(), AcActivities: [] },
        ]);
      },
      count() {
        return Promise.resolve(0);
      },
    },
    AcActivity: {
      setOrganizationUsersForActivities(
        _activities: unknown,
        callback: () => void,
      ) {
        callback();
      },
    },
    User: {},
    Image: {},
    Post: { unscoped: () => ({}) },
    Community: {},
    Group: {},
    Point: { unscoped: () => ({}) },
  };
  const runRequest = (query: Parameters<typeof notificationPage>[2]) =>
    notificationPage(models as unknown as ModelRegistry, 42, query);

  await runRequest({ beforeDate: "2025-01-01T00:00:00.000Z" });
  await runRequest({ afterDate: "2024-01-01T00:00:00.000Z" });

  assert.deepEqual(firstQueryWhere, [
    {
      user_id: 42,
      updated_at: { [Op.lt]: new Date("2025-01-01T00:00:00.000Z") },
    },
    {
      user_id: 42,
      updated_at: { [Op.gt]: new Date("2024-01-01T00:00:00.000Z") },
    },
  ]);
});
