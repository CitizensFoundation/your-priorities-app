import { Op, QueryTypes, type Sequelize, type Transaction } from "sequelize";
import { DataTypes } from "../models/schema.js";
import { defineTable, type Row } from "../models/queries.js";
import { ConflictError, NotFoundError } from "./services/errors.js";

type Workspace = Row<{ groupId: number; data: YpWorkflowState }>;
type Document = Row<{
  groupId: number;
  kind: string;
  id: string;
  data: NonNullable<unknown>;
}>;
// PostgreSQL returns BIGINT as a string. Event payloads carry the numeric sequence.
type Event = Row<{
  groupId: number;
  seq: number | string;
  key: string;
  data: YpWorkflowEvent;
}>;

export interface WorkflowTransaction {
  state: YpWorkflowState;
  get<T>(kind: string, id: string): Promise<T | undefined>;
  put<T extends NonNullable<unknown>>(
    kind: string,
    id: string,
    data: T,
  ): Promise<void>;
  remove(kind: string, id: string): Promise<void>;
  list<T>(kind: string): Promise<T[]>;
  sourceManifests(hashes: string[]): Promise<Map<string, string>>;
  emit(
    type: string,
    data: Record<string, YpWorkflowJson>,
    key?: string,
  ): Promise<void>;
}
export interface WorkflowStore {
  create(state: YpWorkflowState): Promise<void>;
  transact<T>(
    groupId: number,
    work: (tx: WorkflowTransaction) => Promise<T>,
  ): Promise<T>;
  events(
    groupId: number,
    after: number,
    limit?: number,
  ): Promise<YpWorkflowEvent[]>;
  groups(): Promise<number[]>;
}

/** One locked workspace row serializes leases, run transitions, and all money reservations.
 * The lock and ledger writes share the same Postgres transaction, across API processes. */
export class SequelizeWorkflowStore implements WorkflowStore {
  readonly Workspace;
  readonly Document;
  readonly Event;
  constructor(readonly sequelize: Sequelize) {
    this.Workspace = defineTable<Workspace>(
      sequelize,
      "YpLiveWorkflowWorkspace",
      {
        groupId: { type: DataTypes.INTEGER, primaryKey: true },
        data: { type: DataTypes.JSONB, allowNull: false },
      },
      { tableName: "yp_live_workflow_workspaces", timestamps: false },
    );
    this.Document = defineTable<Document>(
      sequelize,
      "YpLiveWorkflowDocument",
      {
        groupId: { type: DataTypes.INTEGER, primaryKey: true },
        kind: { type: DataTypes.STRING(64), primaryKey: true },
        id: { type: DataTypes.STRING(160), primaryKey: true },
        data: { type: DataTypes.JSONB, allowNull: false },
      },
      { tableName: "yp_live_workflow_documents", timestamps: false },
    );
    this.Event = defineTable<Event>(
      sequelize,
      "YpLiveWorkflowEvent",
      {
        groupId: { type: DataTypes.INTEGER, primaryKey: true },
        seq: { type: DataTypes.BIGINT, primaryKey: true },
        key: { type: DataTypes.STRING(240), allowNull: false },
        data: { type: DataTypes.JSONB, allowNull: false },
      },
      { tableName: "yp_live_workflow_events", timestamps: false },
    );
  }
  async create(state: YpWorkflowState) {
    const [, created] = await this.Workspace.findOrCreate({
      where: { groupId: state.groupId },
      defaults: { groupId: state.groupId, data: state },
    });
    if (!created)
      throw new ConflictError("This group already has a live workspace");
  }
  async groups() {
    return (await this.Workspace.findAll({ attributes: ["groupId"] })).map(
      (r) => r.groupId,
    );
  }
  async transact<T>(
    groupId: number,
    work: (tx: WorkflowTransaction) => Promise<T>,
  ): Promise<T> {
    return this.sequelize.transaction(async (transaction) => {
      const row = await this.Workspace.findByPk(groupId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!row) throw new NotFoundError("Live workspace", groupId);
      const state = structuredClone(row.data);
      const tx = this.makeTransaction(groupId, state, transaction);
      const result = await work(tx);
      row.data = state;
      await row.save({ transaction });
      return result;
    });
  }
  private makeTransaction(
    groupId: number,
    state: YpWorkflowState,
    transaction: Transaction,
  ): WorkflowTransaction {
    const documentWhere = (kind: string, id: string) => ({ groupId, kind, id });
    return {
      state,
      get: async <T>(kind: string, id: string) =>
        (
          await this.Document.findOne({
            where: documentWhere(kind, id),
            transaction,
          })
        )?.data as T | undefined,
      sourceManifests: async (hashes) => {
        // Avoid loading every historical package's TypeScript and schemas on each refresh.
        if (!hashes.length) return new Map();
        const manifests = await this.sequelize.query<{
          id: string;
          manifest: string | null;
        }>(
          `SELECT id, data->'files'->>'manifest.json' AS manifest
           FROM yp_live_workflow_documents WHERE "groupId"=$1 AND kind='source' AND id=ANY($2::text[])`,
          { bind: [groupId, hashes], transaction, type: QueryTypes.SELECT },
        );
        const result = new Map<string, string>();
        for (const { id, manifest } of manifests)
          if (manifest) result.set(id, manifest);
        return result;
      },
      put: async (kind, id, data) => {
        await this.Document.upsert(
          { groupId, kind, id, data },
          { transaction },
        );
      },
      remove: async (kind, id) => {
        await this.Document.destroy({
          where: documentWhere(kind, id),
          transaction,
        });
        if (kind === "asset") {
          await this.sequelize.query(
            `WITH invalidated AS (
              DELETE FROM yp_live_workflow_documents WHERE "groupId"=$1 AND kind='record-index'
                AND (data->'assetIds') @> jsonb_build_array($2::text) RETURNING id
            ) DELETE FROM yp_live_workflow_records WHERE "groupId"=$1
              AND "runId" IN (SELECT id::uuid FROM invalidated)`,
            { bind: [groupId, id], transaction },
          );
        }
      },
      list: async <T>(kind: string) =>
        (
          await this.Document.findAll({ where: { groupId, kind }, transaction })
        ).map((r) => r.data as T),
      emit: async (type, data, key) => {
        key ??= `api:${state.nextEvent + 1}`;
        if (await this.Event.findOne({ where: { groupId, key }, transaction }))
          return;
        const event: YpWorkflowEvent = {
          seq: ++state.nextEvent,
          key,
          type,
          data,
          at: new Date().toISOString(),
        };
        await this.Event.create(
          { groupId, seq: event.seq, key, data: event },
          { transaction },
        );
      },
    };
  }
  async events(groupId: number, after: number, limit = 200) {
    return (
      await this.Event.findAll({
        where: { groupId, seq: { [Op.gt]: after } },
        order: [["seq", "ASC"]],
        limit: Math.min(limit, 500),
      })
    ).map((r) => r.data);
  }
}
