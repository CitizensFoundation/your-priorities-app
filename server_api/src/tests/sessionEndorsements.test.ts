import assert from "node:assert/strict";
import { test } from "node:test";
import { getSessionEndorsements } from "../utils/sessionEndorsements.js";

// The database test in test/http/sessionEndorsements.ts exercises the actual
// PostgreSQL JSONB filters and scopes for pending and rejected submissions.
test("session vote directions preserve post locations and stored magnitudes", async () => {
  const magnitudes = [-3, -1, 0, 1, 2];
  const rows = magnitudes.map((value, index) => ({
    value,
    toJSON() {
      return {
        id: index + 1,
        value: this.value,
        post_id: 41 + index,
        Post: { group_id: 3 },
      };
    },
  }));
  const models = {
    Post: {
      CONTENT_IDEA: 0,
      unscoped() {
        return this;
      },
    },
    Endorsement: {
      async findAll() {
        return rows;
      },
    },
  } as unknown as Parameters<typeof getSessionEndorsements>[0];
  for (const privateSession of [true, false]) {
    const votes = await getSessionEndorsements(models, 7, privateSession);
    assert.deepEqual(
      votes.map((vote) => vote.value),
      [-1, -1, 0, 1, 1],
    );
    assert.deepEqual(
      votes.map((vote) => vote.Post?.group_id),
      [3, 3, 3, 3, 3],
    );
    assert.deepEqual(
      rows.map((row) => row.value),
      magnitudes,
    );
  }
});
