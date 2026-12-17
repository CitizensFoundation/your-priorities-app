import { readFile } from "node:fs/promises";
import { QueryTypes, type Sequelize, type Transaction } from "sequelize";
import { z } from "zod";
import type { AssetService } from "./assets.js";
import { resolveFrozenPackageView } from "./packages.js";
import { analyze, type AnalyzerAction } from "./skillsFirstAnalyzer/service.js";
import { withDataset } from "./skillsFirstAnalyzer/db.js";
import { projectRecords } from "./recordProjection.js";
import { decodeStage } from "./runner/stageOutput.js";
import { fingerprint } from "./schemas.js";
import { NotFoundError, ValidationError } from "./services/errors.js";

const maxFilterLength = 4000;
const scalar = z.union([
  z.string().max(500),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const paging = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});
const pageQuery = paging
  .extend({
    search: z.string().trim().max(200).default(""),
    filters: z.string().max(maxFilterLength).optional(),
    sort: z.string().max(80).optional(),
    direction: z.enum(["asc", "desc"]).default("asc"),
  })
  .strict();

const table = "yp_live_workflow_records";
const scope = '"groupId"=$1 AND "runId"=$2';
const identifiers = '"recordType", "recordId", "parentRecordId", identity';
const columns = identifiers + ", data";
// Internal source order is outside the manifest field namespace. The analyzer
// uses it to return the same representative as the first matching workbook row.
const publicColumns = identifiers + ", (data - '_ordinal') AS data";
// Keep the tagged key private for grouping and evidence joins.
function publicRecord(row: YpViewRecord): YpViewRecord {
  return { ...row, identity: row.identity.slice(2) };
}

interface Selection {
  run: YpWorkflowRun;
  packageId: string;
  manifest: string;
  stamp: string | null;
}

export class PackageRecords {
  constructor(
    private readonly db: Sequelize,
    private readonly assets: AssetService,
  ) {}

  private async selection(bind: [number, string], transaction: Transaction) {
    const [state] = await this.db.query<Selection>(
      `
        SELECT r.data AS run, w.data->'config'->>'packageId' AS "packageId",
          s.data->'files'->>'manifest.json' AS manifest, i.data->>'stamp' AS stamp
        FROM yp_live_workflow_documents r
        JOIN yp_live_workflow_workspaces w USING ("groupId")
        LEFT JOIN yp_live_workflow_documents s ON s."groupId"=r."groupId"
          AND s.kind='source' AND s.id=r.data->>'sourceHash'
        LEFT JOIN yp_live_workflow_documents i ON i."groupId"=r."groupId"
          AND i.kind='record-index' AND i.id=r.id
        WHERE r."groupId"=$1 AND r.kind='run' AND r.id=$2`,
      { bind, transaction, type: QueryTypes.SELECT },
    );
    if (!state) throw new NotFoundError("Run", bind[1]);
    return state;
  }

  private current(run: YpWorkflowRun, view: YpPackageView) {
    const stage = [...run.nodeIds]
      .reverse()
      .find((id) => view.stages.includes(id) && run.stageOutputs?.[id]);
    if (!stage) return;
    const output = run.stageOutputs![stage];
    const assetIds = output.assets.map((asset) => asset.id);
    const stamp = fingerprint([
      "projection-v9",
      run.sourceHash,
      stage,
      output.checksum,
      output.assets.map(({ id, checksum, bytes }) => [id, checksum, bytes]),
      view,
    ]);
    return { stage, output, assetIds, stamp };
  }

  private async retained(
    groupId: number,
    assetIds: string[],
    transaction: Transaction,
    lock: boolean,
  ) {
    const retained = await this.db.query<{ id: string }>(
      `SELECT id FROM yp_live_workflow_documents WHERE "groupId"=$1 AND kind='asset'
        AND id=ANY($2::text[]) ORDER BY id ${lock ? "FOR KEY SHARE" : ""}`,
      { bind: [groupId, assetIds], transaction, type: QueryTypes.SELECT },
    );
    return retained.length === assetIds.length;
  }

  // This transaction owns only the per-run advisory lock during file I/O,
  // decoding and projection. LIKE copies neither indexes nor the workspace
  // foreign key, so these inserts do not conflict with workflow operations.
  private async prepare(
    groupId: number,
    runId: string,
    view: YpPackageView,
    output: YpWorkflowStageOutput,
    transaction: Transaction,
    signal?: AbortSignal,
  ) {
    const chunks: string[] = [];
    let bytes = 0;
    for (const asset of output.assets) {
      signal?.throwIfAborted();
      bytes += asset.bytes;
      if (asset.bytes > 1_048_576 || bytes > 128 * 1024 ** 2)
        throw new ValidationError("Stage exceeds package view size limit");
      chunks.push(await readFile(this.assets.path(groupId, asset.id), "utf8"));
    }
    signal?.throwIfAborted();
    const rows = decodeStage(chunks, output);
    chunks.length = 0;
    await this.db.query(
      `CREATE TEMP TABLE pending_workflow_records (LIKE ${table}) ON COMMIT DROP`,
      { transaction },
    );
    let batch: YpViewRecord[] = [];
    const save = async () => {
      signal?.throwIfAborted();
      await this.db.query(
        `INSERT INTO pending_workflow_records ("groupId", "runId", ${columns})
         SELECT $1, $2, ${columns} FROM jsonb_to_recordset($3::jsonb)
         AS entries("recordType" text, "recordId" text, "parentRecordId" text, identity text, data jsonb)`,
        { bind: [groupId, runId, JSON.stringify(batch)], transaction },
      );
      batch = [];
    };
    let ordinal = 0;
    for (const record of projectRecords(view, rows)) {
      record.data._ordinal = ordinal++;
      batch.push(record);
      if (batch.length === 250) await save();
    }
    if (batch.length) await save();
  }

  private async withView<T>(
    groupId: number,
    runId: string,
    work: (
      view: YpPackageView | undefined,
      stage: string | null,
      tx: Transaction,
      stamp: string,
    ) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const bind: [number, string] = [groupId, runId];
    // Never upgrade a shared lock in place. Commit first, then check the
    // latest stamp under exclusive ownership before doing any rebuild work.
    let rebuild = false;
    for (;;) {
      signal?.throwIfAborted();
      const result = await this.db.transaction(async (transaction) => {
        await this.db.query(
          rebuild
            ? "SELECT pg_advisory_xact_lock($1::int, hashtext($2))"
            : "SELECT pg_advisory_xact_lock_shared($1::int, hashtext($2))",
          { bind, transaction },
        );
        signal?.throwIfAborted();
        const state = await this.selection(bind, transaction);
        const view = state.manifest
          ? await resolveFrozenPackageView(state.packageId, state.manifest)
          : undefined;
        const current = view && this.current(state.run, view);
        const ready = current !== undefined && state.stamp === current.stamp;
        if (rebuild && (!current || ready)) return null;
        if (
          !view ||
          !current ||
          !(await this.retained(groupId, current.assetIds, transaction, ready))
        ) {
          if (rebuild) return null;
          return { value: await work(view, null, transaction, "empty") };
        }
        const { stage, output, stamp, assetIds } = current;
        if (ready)
          return { value: await work(view, stage, transaction, stamp) };
        if (!rebuild) return "rebuild" as const;

        try {
          await this.prepare(groupId, runId, view, output, transaction, signal);
        } catch (error) {
          // Deletion can legitimately unlink an asset while we read it.
          if (
            (error as NodeJS.ErrnoException).code === "ENOENT" &&
            !(await this.retained(groupId, assetIds, transaction, false))
          )
            return null;
          throw error;
        }

        // Only the atomic replacement needs the workspace lock. Follow the
        // deletion lock order, then read again after any concurrent update.
        signal?.throwIfAborted();
        await this.db.query(
          'SELECT 1 FROM yp_live_workflow_workspaces WHERE "groupId"=$1 FOR KEY SHARE',
          { bind: [groupId], transaction },
        );
        const latest = await this.selection(bind, transaction);
        if (
          latest.packageId !== state.packageId ||
          latest.manifest !== state.manifest ||
          this.current(latest.run, view)?.stamp !== stamp ||
          !(await this.retained(groupId, assetIds, transaction, true))
        )
          return null;
        signal?.throwIfAborted();
        await this.db.query(`DELETE FROM ${table} WHERE ${scope}`, {
          bind,
          transaction,
        });
        await this.db.query(
          `INSERT INTO ${table} ("groupId", "runId", ${columns})
           SELECT "groupId", "runId", ${columns} FROM pending_workflow_records`,
          { transaction },
        );
        await this.db.query(
          `INSERT INTO yp_live_workflow_documents ("groupId", kind, id, data)
           VALUES ($1, 'record-index', $2, $3::jsonb)
           ON CONFLICT ("groupId", kind, id) DO UPDATE SET data=EXCLUDED.data`,
          {
            bind: [
              ...bind,
              JSON.stringify({
                stamp,
                stage,
                checksum: output.checksum,
                assetIds,
              }),
            ],
            transaction,
          },
        );
        // Release the workspace lock before running even the first reader.
        // Re-resolve the stage in case another output completed in between.
        return null;
      });
      if (result && result !== "rebuild") return result.value;
      rebuild = result === "rebuild";
    }
  }

  async analyzer(
    groupId: number,
    runId: string,
    action: AnalyzerAction | "revision",
    input?: unknown,
    onStage?: (stamp: string) => void,
    signal?: AbortSignal,
  ) {
    return this.withView(
      groupId,
      runId,
      async (view, stage, transaction, stamp) => {
        signal?.throwIfAborted();
        if (view?.component !== "skills-first")
          throw new NotFoundError("Skills First view", runId);
        onStage?.(stamp);
        if (action === "revision") return { stage };
        if (action === "view") return true;
        return withDataset(
          this.db,
          transaction,
          groupId,
          runId,
          stage,
          () => analyze(action, input),
          signal,
        );
      },
      signal,
    );
  }

  async synchronize(groupId: number, runId: string) {
    return this.withView(groupId, runId, async (_view, stage) => stage);
  }

  async page(
    groupId: number,
    runId: string,
    query: unknown,
  ): Promise<YpRecordPage> {
    const q = pageQuery.parse(query);
    let filters: Record<string, YpViewValue> = {};
    if (q.filters) {
      try {
        filters = z.record(z.string(), scalar).parse(JSON.parse(q.filters));
      } catch {
        throw new ValidationError("Invalid record filters");
      }
    }
    return this.withView(
      groupId,
      runId,
      async (view, stage, transaction, stageStamp) => {
        if (!view) throw new NotFoundError("Package view", runId);
        const sort = q.sort ?? view.sorts[0];
        if (
          !view.sorts.includes(sort) ||
          Object.keys(filters).some((k) => !view.filters.includes(k))
        )
          throw new ValidationError("Unknown package filter or sort field");
        if (!stage)
          return { view, stage, stageStamp, rows: [], total: 0, facets: [] };
        const bind = [
          groupId,
          runId,
          view.recordType,
          JSON.stringify(filters),
          q.search,
        ];
        const where = `${scope} AND "recordType"=$3 AND data @> $4::jsonb
        AND ($5='' OR EXISTS (SELECT 1 FROM jsonb_each_text(data - '_ordinal') f
          WHERE strpos(lower(f.value), lower($5)) > 0))`;
        const [count] = await this.db.query<{ total: number }>(
          `SELECT count(DISTINCT identity)::int total
        FROM ${table} WHERE ${where}`,
          { bind, transaction, type: QueryTypes.SELECT },
        );
        const rows = await this.db.query<YpViewRecord>(
          `SELECT ${publicColumns} FROM
        (SELECT DISTINCT ON (identity) ${columns} FROM ${table} WHERE ${where}
         ORDER BY identity, (data->>'_ordinal')::int, "recordId") matches
        ORDER BY NULLIF(data->$6::text, 'null'::jsonb) ${q.direction === "desc" ? "DESC" : "ASC"} NULLS LAST, identity
        LIMIT $7 OFFSET $8`,
          {
            bind: [...bind, sort, q.limit, q.offset],
            transaction,
            type: QueryTypes.SELECT,
          },
        );
        const facets = await this.db.query<YpRecordPage["facets"][number]>(
          `
        WITH counts AS (SELECT f.key field, f.value, count(DISTINCT identity)::int count FROM
        (SELECT identity, data FROM ${table} WHERE ${where}) matches
        CROSS JOIN LATERAL jsonb_each(matches.data) f WHERE f.key=ANY($6::text[])
        GROUP BY f.key, f.value),
        ranked AS (SELECT *, row_number() OVER (PARTITION BY field ORDER BY count DESC, value) AS rank FROM counts)
        SELECT field, value, count FROM ranked WHERE rank <= 50 ORDER BY field, rank`,
          {
            bind: [...bind, view.filters],
            transaction,
            type: QueryTypes.SELECT,
          },
        );
        // Match the request validator, including JSON escaping and any other
        // active facets. Long text remains accessible in records and search.
        const selectable = facets.filter(
          ({ field, value }) =>
            scalar.safeParse(value).success &&
            JSON.stringify({ ...filters, [field]: value }).length <=
              maxFilterLength,
        );
        return {
          view,
          stage,
          stageStamp,
          rows: rows.map(publicRecord),
          total: count.total,
          facets: selectable,
        };
      },
    );
  }

  async detail(
    groupId: number,
    runId: string,
    id: string,
    query: unknown,
    onStage?: (stamp: string) => void,
  ) {
    const q = paging.strict().parse(query);
    return this.withView(
      groupId,
      runId,
      async (view, stage, transaction, stamp) => {
        onStage?.(stamp);
        if (!view || !stage) throw new NotFoundError("Record", id);
        const bind = [groupId, runId, view.recordType, id];
        const [record] = await this.db.query<YpViewRecord>(
          `SELECT ${publicColumns} FROM ${table}
        WHERE ${scope} AND "recordType"=$3 AND "recordId"=$4`,
          { bind, transaction, type: QueryTypes.SELECT },
        );
        if (!record) throw new NotFoundError("Record", id);
        // Include evidence from every source row sharing this business identity.
        const related = await this.db.query<YpViewRecord>(
          `SELECT ${publicColumns} FROM ${table}
        WHERE ${scope} AND identity=$3 AND ("recordId"<>$4 OR "parentRecordId" IS NOT NULL)
        ORDER BY array_position($7::text[], "recordType"::text), (data->>'_ordinal')::int, "recordId" LIMIT $5 OFFSET $6`,
          {
            bind: [
              groupId,
              runId,
              record.identity,
              id,
              q.limit + 1,
              q.offset,
              // Show source rows before their children, even across pages.
              [view.recordType, ...view.children.map((c) => c.recordType)],
            ],
            transaction,
            type: QueryTypes.SELECT,
          },
        );
        return {
          stageStamp: stamp,
          record: publicRecord(record),
          related: related.slice(0, q.limit).map(publicRecord),
          more: related.length > q.limit,
        };
      },
    );
  }
}
