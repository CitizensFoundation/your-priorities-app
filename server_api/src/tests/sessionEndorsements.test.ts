import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { DataTypes, Sequelize, Transaction } from "sequelize";
import { countGroupVotes, getSessionEndorsements } from "../utils/sessionEndorsements.cjs";

test("a private session counts its author's moderated ideas without exposing other hidden posts", async t => {
  // Exercise Sequelize's actual scope handling and join on a local database.
  const sql = new DatabaseSync(":memory:");
  const sequelize = new Sequelize({ dialect: "postgres", logging: false });
  t.after(async () => { sql.close(); await sequelize.close(); });
  const Post = sequelize.define("Post", {
    group_id: DataTypes.INTEGER, user_id: DataTypes.INTEGER, deleted: DataTypes.BOOLEAN, status: DataTypes.STRING,
  }, { tableName: "posts", defaultScope: { where: { deleted: false, status: "published" } } });
  const Endorsement = sequelize.define("Endorsement", {
    value: DataTypes.INTEGER, user_id: DataTypes.INTEGER, deleted: DataTypes.BOOLEAN,
  }, { tableName: "endorsements", defaultScope: { where: { deleted: false } } });
  Endorsement.belongsTo(Post, { foreignKey: "post_id" });
  sql.exec(`
    CREATE TABLE posts (id INTEGER, group_id INTEGER, user_id INTEGER, deleted BOOLEAN, status TEXT);
    CREATE TABLE endorsements (id INTEGER, post_id INTEGER, user_id INTEGER, value INTEGER, deleted BOOLEAN);
    INSERT INTO posts VALUES
      (41, 1, 8, false, 'published'), (42, 1, 7, false, 'blocked'), (43, 2, 8, false, 'blocked'),
      (44, 1, 7, true, 'blocked'), (45, 1, 7, true, 'published'), (46, 2, 7, false, 'published');
    INSERT INTO endorsements VALUES
      (1, 41, 7, 1, false), (2, 42, 7, 1, false), (3, 43, 7, 1, false),
      (4, 44, 7, 1, false), (5, 45, 7, 1, false), (6, 46, 7, 1, true),
      (7, 41, 8, 1, false), (8, 46, 7, -1, false);
  `);
  const models = { Endorsement, Post } as unknown as Parameters<typeof getSessionEndorsements>[0];
  let statement: string;
  const tx = new Transaction(sequelize, {});
  t.mock.method(sequelize, "query", async (query: string, options: { transaction?: unknown }) => {
    if (/count\(/i.test(query)) {
      assert.equal(options.transaction, tx);
      return sql.prepare(query).get();
    }
    statement = query;
    return [];
  });
  const votes = async (privateSession: boolean) => {
    statement = "";
    await getSessionEndorsements(models, 7, privateSession);
    const rows = sql.prepare(statement).all();
    return rows.map(row => [row.post_id, row["Post.group_id"], row.value]).sort();
  };
  assert.deepEqual(await votes(true), [[41, 1, 1], [42, 1, 1], [46, 2, -1]]);
  assert.deepEqual(await votes(false), [[41, 1, 1], [46, 2, -1]]);
  assert.equal(await countGroupVotes(models, 7, 1, tx), 2);
  assert.equal(await countGroupVotes(models, 7, 2, tx), 0);
  assert.equal(await countGroupVotes(models, 8, 1, tx), 1);
});
