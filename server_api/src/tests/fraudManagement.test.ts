import "./offline.js";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { Op, Transaction } from "sequelize";
import models from "../models/index.cjs";
import { compress } from "../services/engine/moderation/fraud/compress.js";
import { scanGroups } from "../services/engine/moderation/fraud/scoring.js";
import { FraudDelete } from "../services/engine/moderation/fraud/FraudDelete.js";
import {
  MAX_FRAUD_IDS_TO_DELETE,
  validateFraudActionRequest,
} from "../services/engine/moderation/fraud/FraudRequestValidation.js";
import { validateAuditReportCommunity } from "../services/engine/moderation/fraud/CreateFraudAuditReport.js";
import {
  sanitizeWorksheetName,
  reportName,
} from "../services/engine/reports/workbook.js";
import type {
  Action,
  FraudItem,
} from "../services/engine/moderation/fraud/types.js";

after(() => models.sequelize.close());

const action: Action = {
  type: "delete-items",
  jobId: 1,
  collectionType: "endorsements",
  selectedMethod: "byIpAddress",
  userId: 2,
  communityId: 3,
};
const makeFraudItem = (overrides: Partial<FraudItem> = {}): FraudItem => {
  return {
    id: 1,
    created_at: new Date("2026-01-01T00:00:00.000Z"),
    value: 1,
    post_id: 10,
    user_id: 20,
    user_agent: "test-agent",
    ip_address: "127.0.0.1",
    data: {},
    confidenceScore: "80%",
    User: {
      id: 20,
      email: "user@example.com",
      name: "User",
    },
    Post: {
      id: 10,
      name: "Post",
    },
    ...overrides,
  };
};

test("fraud scan compression tolerates missing user associations", () => {
  const engine = compress(
    [
      {
        key: "127.0.0.1:fingerprint",
        items: [
          makeFraudItem({
            User: null,
          }),
        ],
      },
    ],
    "ratings",
  );
  assert.deepEqual(engine.cEmails, [""]);
  assert.deepEqual(engine.cNames, [""]);
  assert.equal(engine.items[0].User?.email, 0);
  assert.equal(engine.items[0].User?.name, 0);
});

test("fraud scan compression tolerates missing parent associations", () => {
  const ratingsEngine = compress(
    [
      {
        key: "127.0.0.1:fingerprint",
        items: [
          makeFraudItem({
            Post: null,
          }),
        ],
      },
    ],
    "ratings",
  );
  assert.deepEqual(ratingsEngine.cPostNames, [""]);
  assert.equal(ratingsEngine.items[0].Post?.name, 0);

  const pointQualityEngine = compress(
    [
      {
        key: "127.0.0.1:fingerprint",
        items: [
          makeFraudItem({
            Point: null,
          }),
        ],
      },
    ],
    "pointQualities",
  );
  assert.deepEqual(pointQualityEngine.cPostNames, [""]);
  assert.equal(pointQualityEngine.items[0].Point?.Post?.name, 0);
});

test("post fraud detection counts post rows by id", () => {
  const postItems = Array.from({ length: 20 }, (_value, index) => {
    return makeFraudItem({
      id: index + 1,
      post_id: undefined,
      created_at: new Date(
        `2026-01-01T00:${String(index).padStart(2, "0")}:00.000Z`,
      ),
      data: {
        browserFingerprint: "fingerprint",
      },
    });
  });
  const byIpFingerprint = scanGroups(postItems, {
    collectionType: "posts",
    selectedMethod: "byIpFingerprint",
  });
  const byIpAddress = scanGroups(postItems, {
    collectionType: "posts",
    selectedMethod: "byIpAddress",
  });

  assert.equal(byIpFingerprint.length, 1);
  assert.equal(byIpFingerprint[0].items.length, 20);
  assert.equal(byIpAddress.length, 1);
  assert.equal(byIpAddress[0].items.length, 20);
});

test("fraud scanner notifier is safe to import", async (t) => {
  const exit = t.mock.method(process, "exit", () => {
    throw new Error("Unexpected process.exit");
  });
  const { FraudScannerNotifier, runFraudScannerNotifier } =
    await import("../services/engine/moderation/fraud/FraudScannerNotifier.js");
  assert.equal(typeof FraudScannerNotifier, "function");
  assert.equal(typeof runFraudScannerNotifier, "function");
  assert.equal(exit.mock.callCount(), 0);
});

test("fraud delete grouping tolerates missing user associations", () => {
  const engine = new FraudDelete(action);
  const itemsToDelete = engine.getAllItemsExceptOne([
    makeFraudItem({
      id: 1,
      created_at: new Date("2026-01-01T00:00:00.000Z"),
      User: null,
    }),
    makeFraudItem({
      id: 2,
      created_at: new Date("2026-01-02T00:00:00.000Z"),
      User: undefined,
    }),
  ]);

  assert.equal(itemsToDelete.length, 1);
  assert.equal(itemsToDelete[0].id, 1);
});

test("rating fraud deletion preserves one row per custom rating dimension", () => {
  const engine = new FraudDelete({
    ...action,
    collectionType: "ratings",
  });
  const itemsToDelete = engine.getAllItemsExceptOne([
    makeFraudItem({
      id: 1,
      type_index: 0,
      created_at: new Date("2026-01-01T00:00:00.000Z"),
    }),
    makeFraudItem({
      id: 2,
      type_index: 0,
      created_at: new Date("2026-01-02T00:00:00.000Z"),
    }),
    makeFraudItem({
      id: 3,
      type_index: 1,
      created_at: new Date("2026-01-01T00:00:00.000Z"),
    }),
    makeFraudItem({
      id: 4,
      type_index: 1,
      created_at: new Date("2026-01-02T00:00:00.000Z"),
    }),
  ]);

  assert.deepEqual(
    itemsToDelete.map((item) => item.id),
    [2, 4],
  );
});

test("fraud deletion and audit log share one transaction", async (t) => {
  const transaction = { id: "tx", LOCK: Transaction.LOCK };
  type Options = {
    transaction: typeof transaction;
    lock?: boolean | string | { level: string; of: unknown };
  };
  type Audit = {
    deleteData: { idsToDelete: number[]; requestedIdsToDelete: number[] };
  };
  const calls: string[] = [];
  const record = (operation: string, options: Options) => {
    assert.equal(options.transaction, transaction, operation);
    calls.push(operation);
  };
  t.mock.method(
    models.sequelize,
    "transaction",
    (callback: (tx: typeof transaction) => Promise<void>) =>
      callback(transaction),
  );
  t.mock.method(
    models.AcBackgroundJob,
    "findOne",
    async (options: Options & { lock: boolean }) => {
      record("load job", options);
      assert.equal(options.lock, true);
      return {
        internal_data: { idsToDelete: [1, 2], userId: 2, communityId: 3 },
        async update(
          values: { progress: number; internal_data: { auditLogId: number } },
          options: Options,
        ) {
          record("complete", options);
          assert.equal(values.progress, 100);
          assert.equal(values.internal_data.auditLogId, 123);
        },
      };
    },
  );
  t.mock.method(models.Endorsement, "findAll", async (options: Options) => {
    record(options.lock ? "lock votes" : "locate votes", options);
    if (options.lock)
      assert.deepEqual(options.lock, {
        level: Transaction.LOCK.UPDATE,
        of: models.Endorsement,
      });
    return [1, 2].map((id) => ({
      get: () =>
        makeFraudItem({
          id,
          created_at: new Date(Date.UTC(2026, 0, id)),
          Post: { id: 10, name: "Post", Group: { id: 7 } },
        }),
    }));
  });
  t.mock.method(
    models.Post,
    "findAll",
    async (options: Options & { order: unknown; where: object }) => {
      record("lock posts", options);
      assert.equal(options.lock, Transaction.LOCK.UPDATE);
      assert.deepEqual(options.order, [["id", "asc"]]);
      assert.deepEqual(options.where, { id: [10] });
      return [{ id: 10 }];
    },
  );
  t.mock.method(models.User, "findAll", async (options: Options) => {
    record("load voters", options);
    return [makeFraudItem().User];
  });
  t.mock.method(
    models.Endorsement,
    "update",
    async (changes: object, options: Options & { where: object }) => {
      record("delete", options);
      assert.deepEqual(changes, { deleted: true });
      assert.deepEqual(options.where, { id: [2], deleted: false });
      return [1];
    },
  );
  t.mock.method(models.User, "findOne", async (options: Options) => {
    record("load admin", options);
    return { name: "Admin" };
  });
  let audit!: Audit;
  t.mock.method(
    models.GeneralDataStore,
    "create",
    async (entry: { data: Audit }, options: Options) => {
      record("write audit", options);
      audit = entry.data;
      return { id: 123 };
    },
  );
  t.mock.method(models.Community, "findOne", async (options: Options) => {
    record("load community", options);
    assert.equal(options.lock, Transaction.LOCK.NO_KEY_UPDATE);
    return {
      data: {},
      async save(options: Options) {
        record("link audit", options);
      },
      async update(_values: object, options: Options) {
        record("save counters", options);
      },
    };
  });
  t.mock.method(models.Endorsement, "count", async (options: Options) => {
    record("count votes", options);
    return 1;
  });
  t.mock.method(models.Point, "count", async (options: Options) => {
    record("count points", options);
    return 0;
  });
  t.mock.method(
    models.Post,
    "update",
    async (_values: object, options: Options) => {
      record("recount post", options);
    },
  );
  t.mock.method(
    models.Group,
    "findAll",
    async (options: Options & { order: unknown }) => {
      record("load groups", options);
      assert.equal(options.lock, Transaction.LOCK.NO_KEY_UPDATE);
      assert.deepEqual(options.order, [["id", "asc"]]);
      // Historical posts can be attached to a folder. The folder must be
      // locked for ownership, but its counters come from its children.
      return [{ id: 7, is_group_folder: true }];
    },
  );
  t.mock.method(
    models.Group,
    "count",
    async (options: Options & { where: object }) => {
      record("verify groups", options);
      assert.deepEqual(options.where, {
        community_id: 3,
        is_group_folder: { [Op.not]: true },
      });
      return 0;
    },
  );
  await new FraudDelete(action).deleteItems();
  assert.deepEqual(calls, [
    "load job",
    "locate votes",
    "lock posts",
    "lock votes",
    "load voters",
    "load groups",
    "load community",
    "verify groups",
    "delete",
    "load admin",
    "write audit",
    "link audit",
    "count votes",
    "count votes",
    "count points",
    "recount post",
    "save counters",
    "complete",
  ]);
  assert.deepEqual(audit.deleteData.idsToDelete, [2]);
  assert.deepEqual(audit.deleteData.requestedIdsToDelete, [1, 2]);
});

test("fraud action request validation rejects unsafe and invalid inputs", () => {
  assert.equal(
    validateFraudActionRequest({
      type: "explode",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
    }).error,
    "invalid_fraud_action_type",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "get-items",
      selectedMethod: "byIpFingerprintPointId",
      collectionType: "ratings",
    }).error,
    "invalid_fraud_detection_method",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "get-items",
      selectedMethod: "byIpFingerprintPostId",
      collectionType: "posts",
    }).error,
    "invalid_fraud_detection_method",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "delete-one-item",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
      idsToDelete: [1, 2],
    }).error,
    "single_delete_requires_one_id",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "delete-items",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
      idsToDelete: [],
    }).error,
    "delete_requires_ids",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "delete-items",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
      idsToDelete: "1",
    }).error,
    "invalid_ids_to_delete",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "delete-items",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
      idsToDelete: [1, 0],
    }).error,
    "invalid_ids_to_delete",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "delete-items",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
      idsToDelete: [1, "bad"],
    }).error,
    "invalid_ids_to_delete",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "delete-items",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
      idsToDelete: Array.from(
        { length: MAX_FRAUD_IDS_TO_DELETE + 1 },
        (_value, index) => index + 1,
      ),
    }).error,
    "too_many_ids_to_delete",
  );

  assert.equal(
    validateFraudActionRequest({
      type: "delete-items",
      selectedMethod: "byMissingBrowserFingerprint",
      collectionType: "ratings",
      idsToDelete: [1],
    }).error,
    "bulk_delete_missing_fingerprint_disabled",
  );

  assert.deepEqual(
    validateFraudActionRequest({
      type: "delete-items",
      selectedMethod: "byIpAddress",
      collectionType: "ratings",
      idsToDelete: [3, "2", 3, "2"],
    }),
    { idsToDelete: [3, 2] },
  );

  assert.deepEqual(
    validateFraudActionRequest({
      type: "get-items",
      selectedMethod: "byIpFingerprintPointId",
      collectionType: "pointQualities",
      idsToDelete: [1],
    }),
    { idsToDelete: [1] },
  );
});

test("fraud audit report validates community ownership and xlsx metadata", () => {
  assert.doesNotThrow(() =>
    validateAuditReportCommunity({ workPackage: { communityId: "10" } }, 10),
  );
  assert.throws(
    () =>
      validateAuditReportCommunity({ workPackage: { communityId: 11 } }, 10),
    /does not belong/,
  );
  const filename = reportName(
    "Community_Users_Export_10",
    "Community / With * Invalid : Characters",
    1,
    "xlsx",
  );
  assert.ok(filename.endsWith(".xlsx"));
  assert.ok(!filename.includes("/"));

  const worksheetName = sanitizeWorksheetName(
    "Community Users 10 Admin [With] / Invalid * Long Long Long Long",
  );
  assert.ok(worksheetName.length <= 31);
  assert.equal(/[\\/\*\?:\[\]]/.test(worksheetName), false);

  const apostropheBoundaryName = sanitizeWorksheetName(
    "Community Users 10 ABCDEFGHIJK'LMNO",
  );
  assert.ok(apostropheBoundaryName.length <= 31);
  assert.equal(apostropheBoundaryName.endsWith("'"), false);
  assert.equal(apostropheBoundaryName.startsWith("'"), false);
});
