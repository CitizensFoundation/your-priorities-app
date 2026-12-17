// Structured-query layer over Postgres. Ported from the SQLite version
// (itself ported from the former Python server). Same QueryParams/QueryResult
// contract and, for the same data, the same results as the SQLite version
// (except the order of rows that tie on the sort column); each SQLite
// behaviour reproduced below is marked "SQLite:".
//
// SECURITY: identifiers come only from the live jobs column list
// (getColumnNames) and are double-quoted; every value is a bound parameter.

import { cohorts } from "./domain_filters.js";
import { getDb, getColumnKind, getColumnNames, getRowCount, type ColumnKind } from "./db.js";

const TEXT_SEARCH_COLUMNS = [
  "titleCode", "sourceRecordId", "uniqueId",
  "name", "mainCategory", "subCategory", "educationRequirements",
  "degreeRequirementExplanation", "barriersToNonDegreeApplicants",
  "licenseType", "licenseDescription", "issuingAuthority",
  "alternativeQualifications", "difficultPassages", "reasoning",
  "statedDegreeRequirement", "jobTitleLegal", "error",
];

const CORE_COLUMNS = [
  "titleCode", "name", "mainCategory", "subCategory",
  "needsCollegeDegree", "maximumDegreeRequirement",
  "isDegreeAbsolutelyRequired", "isDegreeDesirable", "substitutionPossible",
  "isLicenseRequired", "licenseType",
  "readabilityLevel", "fleschKincaidGrade",
];

export type FilterValue =
  | string
  | number
  | boolean
  | {
      eq?: unknown;
      neq?: unknown;
      contains?: string;
      not_contains?: string;
      starts_with?: string;
      ends_with?: string;
      in?: unknown[];
      not_in?: unknown[];
      include_values?: unknown[];
      exclude_values?: unknown[];
      gt?: number;
      lt?: number;
      is_null?: boolean;
    };

export interface QueryParams {
  action?: "status" | "preview" | "query";
  free_text?: string;
  value_search?: string;
  filters?: Record<string, FilterValue>;
  columns?: string[] | "all";
  sort?: string;
  sort_direction?: "asc" | "desc";
  limit?: number;
  offset?: number;
  dedupe?: boolean | "source";
  aggregation?: "count" | "count_unique" | "distinct_values" | "group_by" | "min_value" | "max_value";
  aggregation_column?: string;
  group_by?: string;
}

export interface QueryResult {
  status: "ok" | "error";
  error?: string;
  total?: number;
  unique_titles?: number;
  row_count?: number;
  columns?: string[];
  rows?: Record<string, unknown>[];
  aggregation_result?: unknown;
  has_more?: boolean;
}

export async function executeQuery(params: QueryParams): Promise<QueryResult> {
  const action = params.action || "query";
  if (action === "status") return _status();
  if (action === "preview") return _preview(params);
  if (action === "query") return _query(params);
  return { status: "error", error: `Unknown action: ${action}` };
}

async function _status(): Promise<QueryResult> {
  return {
    status: "ok",
    total: await getRowCount(),
    columns: getColumnNames(),
  };
}

// Analysis reads the reconciled job decisions. All Data reads the
// supported source answers, including when another source disagrees.
function relation(params: QueryParams) {
  return params.dedupe === "source" ? "source_jobs" : "jobs";
}

function dedupeKey(params: QueryParams) {
  return params.dedupe === "source" ? '"sourceRecordId"' : "job_key";
}

function countExpression(params: QueryParams) {
  return params.dedupe ? `COUNT(DISTINCT ${dedupeKey(params)})` : "COUNT(*)";
}

async function queryTotals(params: QueryParams, whereSql: string, p: Params) {
  const row = await one(
    `SELECT ${countExpression(params)}::int AS total, COUNT(*)::int AS row_count,
      COUNT(DISTINCT job_key)::int AS unique_titles FROM ${relation(params)} ${whereSql}`, p);
  return { total: row.total as number, row_count: row.row_count as number, unique_titles: row.unique_titles as number };
}

async function _preview(params: QueryParams): Promise<QueryResult> {
  // SECURITY: column names interpolate into the SELECT list, so validate each
  // against the actual schema before use (matching `_query`). Without this a
  // caller can pass `(SELECT … FROM metadata) AS x` as a "column".
  const limit = Math.min(params.limit ?? 10, 50);
  const validCols = new Set(getColumnNames());
  const requested = Array.isArray(params.columns) ? params.columns : null;
  let cols = requested ? requested.filter((c) => typeof c === "string" && validCols.has(c)) : null;
  if (!cols || cols.length === 0) cols = CORE_COLUMNS.slice();
  const colList = cols.map(quoteCol).join(", ");
  const p = new Params();
  // SQLite returned rows in rowid order; Postgres needs the ORDER BY.
  const rows = await all(`SELECT ${colList} FROM ${relation(params)} ORDER BY row_id LIMIT ${p.add(limit, LIMIT)}`, p);
  return { status: "ok", total: rows.length, columns: cols, rows };
}

async function _query(params: QueryParams): Promise<QueryResult> {
  if (params.aggregation) return _aggregate(params);

  const validCols = new Set(getColumnNames());
  let cols: string[];
  if (params.columns === "all" || (Array.isArray(params.columns) && params.columns.length === 1 && params.columns[0] === "all")) {
    cols = getColumnNames();
  } else if (!params.columns) {
    cols = CORE_COLUMNS;
  } else if (Array.isArray(params.columns)) {
    cols = params.columns.filter((c) => validCols.has(c));
    if (cols.length === 0) cols = CORE_COLUMNS;
  } else {
    cols = CORE_COLUMNS;
  }
  const colList = [...new Set([...cols, "uniqueId", "sourceRecordId"])].map(quoteCol).join(", ");

  const p = new Params();
  const clauses = _buildWhere(params, p);
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

  let sortCol = params.sort ?? "name";
  const sortDir = (params.sort_direction ?? "asc").toLowerCase() === "desc" ? "DESC" : "ASC";
  if (!validCols.has(sortCol)) sortCol = "name";

  const limit = Math.min(params.limit ?? 50, 2000);
  const offset = params.offset ?? 0;
  // All data keeps duplicate business identities, without multiplying rows
  // by legal findings or license comparisons. Trees still count unique jobs.
  const distinct = dedupeKey(params);
  const { total, unique_titles } = await queryTotals(params, whereSql, p);

  const page = p.fork();
  const limitOffset = `LIMIT ${page.add(limit, LIMIT)} OFFSET ${page.add(offset, OFFSET)}`;
  let dataSql: string;
  if (params.dedupe) {
    dataSql =
      `SELECT ${colList} FROM (SELECT DISTINCT ON (${distinct}) * FROM ${relation(params)} ${whereSql} ` +
      `ORDER BY ${distinct}, row_id) AS jobs ` +
      `ORDER BY ${orderTerm(sortCol, sortDir)}, ${distinct} COLLATE "C" ${sortDir} ${limitOffset}`;
  } else {
    dataSql =
      `SELECT ${colList} FROM ${relation(params)} ${whereSql} ` +
      `ORDER BY ${orderTerm(sortCol, sortDir)}, row_id ${limitOffset}`;
  }

  const rows = await all(dataSql, page);
  return { status: "ok", total, unique_titles, columns: cols, rows };
}

async function _aggregate(params: QueryParams): Promise<QueryResult> {
  const agg = params.aggregation!;
  const aggCol = params.aggregation_column;
  const groupBy = params.group_by;
  const p = new Params();
  const clauses = _buildWhere(params, p);
  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const validCols = new Set(getColumnNames());

  if (agg === "count") {
    const { total, row_count, unique_titles } = await queryTotals(params, whereSql, p);
    return { status: "ok", aggregation_result: total, row_count, unique_titles };
  }

  if (agg === "count_unique" && aggCol && validCols.has(aggCol)) {
    const sql = `SELECT COUNT(DISTINCT ${aggCol === "uniqueId" ? "job_key" : quoteCol(aggCol)})::int AS cnt FROM ${relation(params)} ${whereSql}`;
    const result = (await one(sql, p)).cnt;
    return { status: "ok", aggregation_result: result };
  }

  if (agg === "distinct_values" && aggCol && validCols.has(aggCol)) {
    const qcol = quoteCol(aggCol);
    const term = getColumnKind(aggCol) === "real" ? qcol : `NULLIF(${qcol}, '') COLLATE "C"`;
    const search = params.value_search?.trim();
    if (search) {
      const label = `COALESCE(NULLIF(${likeTerm(aggCol)}, ''), '(Blanks)')`;
      clauses.push(`${label} ILIKE ${p.add(`%${literalPattern(search)}%`, PATTERN)} ESCAPE '!'`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.min(params.limit ?? 100, 100);
    const sql = `SELECT DISTINCT ${term} AS val FROM ${relation(params)} ${where}
      ORDER BY val NULLS FIRST LIMIT ${p.add(limit + 1, LIMIT)} OFFSET ${p.add(params.offset ?? 0, OFFSET)}`;
    const rows = await all(sql, p);
    return { status: "ok", aggregation_result: rows.slice(0, limit).map((r) => r.val), has_more: rows.length > limit };
  }

  if (agg === "group_by" && groupBy) {
    const groupCols = groupBy.split(",").map((c) => c.trim()).filter((c) => validCols.has(c));
    if (groupCols.length === 0) {
      return { status: "error", error: `No valid columns in group_by: ${groupBy}` };
    }
    const groupClause = groupCols.map(quoteCol).join(", ");
    // A source fallback can have the same visible value as a declared ID.
    // Separate these groups without exposing their internal keys.
    const identityGroup = groupCols.includes("uniqueId") ? ", job_key" : "";
    const ties = groupCols.map((c) => orderTerm(c, "ASC")).join(", ");
    const sql = `SELECT ${groupClause}, ${countExpression(params)}::int AS count FROM ${relation(params)} ${whereSql} GROUP BY ${groupClause}${identityGroup} ORDER BY count DESC, ${ties}${identityGroup}`;
    const rows = await all(sql, p);
    return { status: "ok", aggregation_result: rows };
  }

  if ((agg === "min_value" || agg === "max_value") && aggCol && validCols.has(aggCol)) {
    const fn = agg === "min_value" ? "MIN" : "MAX";
    const sql = `SELECT ${fn}(${sortKey(aggCol)}) AS val FROM ${relation(params)} ${whereSql}`;
    const result = (await one(sql, p)).val;
    return { status: "ok", aggregation_result: result };
  }

  return { status: "error", error: `Unsupported aggregation: ${agg}` };
}

function _buildWhere(params: QueryParams, p: Params): string[] {
  const clauses: string[] = [];
  const validCols = new Set(getColumnNames());

  // Free-text search: OR across text-heavy columns (one bound pattern, reused)
  if (params.free_text) {
    const conds: string[] = [];
    let pattern: string | null = null;
    for (const col of TEXT_SEARCH_COLUMNS) {
      if (validCols.has(col)) {
        pattern ??= p.add(`%${literalPattern(params.free_text)}%`, PATTERN);
        conds.push(`${likeTerm(col)} ILIKE ${pattern} ESCAPE '!'`);
      }
    }
    if (conds.length > 0) clauses.push(`(${conds.join(" OR ")})`);
  }

  const filters = params.filters;
  if (filters) {
    if (filters._cohort !== undefined) {
      const id = filters._cohort;
      if (typeof id !== "string" || !Object.hasOwn(cohorts, id))
        throw new Error("Unknown analysis cohort");
      const { any, exclude } = cohorts[id];
      const where = (filters: Record<string, FilterValue>) =>
        "(" + _buildWhere({ filters }, p).join(" AND ") + ")";
      clauses.push("(" + any.map(where).join(" OR ") + ")");
      if (exclude?.length)
        clauses.push(`job_key NOT IN (SELECT job_key FROM jobs WHERE ${exclude.map(where).join(" OR ")})`);
    }

    // Both branches use the same business-identity window, even when
    // the finding and mandatory-degree decision came from different rows.
    if (typeof filters._noLegalResearchForTitle === "boolean")
      clauses.push(filters._noLegalResearchForTitle ? "NOT has_legal_finding" : "has_legal_finding");

    for (const [col, val] of Object.entries(filters)) {
      if (col.startsWith("_")) continue;
      if (!validCols.has(col)) continue;
      const qcol = quoteCol(col);
      const kind = getColumnKind(col);
      const value = (v: unknown) => p.add(v, { kind: "value", col: kind });
      const like = (pattern: string, not = "") => `${likeTerm(col)} ${not}ILIKE ${p.add(pattern, PATTERN)} ESCAPE '!'`;
      if (val !== null && typeof val === "object" && !Array.isArray(val)) {
        for (const [op, operand] of Object.entries(val as Record<string, unknown>)) {
          if (op === "eq") clauses.push(`${qcol} = ${value(operand)}`);
          else if (op === "neq") clauses.push(`${qcol} != ${value(operand)}`);
          else if (op === "contains") clauses.push(like(`%${literalPattern(operand)}%`));
          else if (op === "not_contains") clauses.push(`(${qcol} IS NULL OR ${like(`%${literalPattern(operand)}%`, "NOT ")})`);
          else if (op === "starts_with") clauses.push(like(`${literalPattern(operand)}%`));
          else if (op === "ends_with") clauses.push(like(`%${literalPattern(operand)}`));
          else if (op === "include_values" || op === "exclude_values") {
            // The picker represents its blank option as "". Keep these
            // semantics separate from the analysis predicates in/not_in.
            if (!Array.isArray(operand)) throw new TypeError("Invalid value selection");
            const nonBlank = operand.filter(v => v !== "");
            const column = kind === "real" ? qcol : `NULLIF(${qcol}, '')`;
            const members = nonBlank.length
              ? `${column} = ANY(${p.add(nonBlank, { kind: "list", col: kind })}::${kind === "real" ? "double precision" : "text"}[])`
              : "FALSE";
            const match = `CASE WHEN ${column} IS NULL THEN ${operand.includes("") ? "TRUE" : "FALSE"} ELSE ${members} END`;
            clauses.push(op === "include_values" ? `(${match})` : `NOT (${match})`);
          }
          else if (op === "in" || op === "not_in") {
            if (!Array.isArray(operand)) throw new TypeError(`Filter "${op}" on ${col} needs an array`);
            // SQLite: `x IN ()` is false and `x NOT IN ()` true, even for NULL x.
            if (operand.length === 0) clauses.push(op === "in" ? "FALSE" : "TRUE");
            else {
              // Typed array parameter: parsed once at bind time (a ::text hop would re-parse it per row).
              const arr = `${p.add(operand, { kind: "list", col: kind })}::${kind === "real" ? "double precision" : "text"}[]`;
              clauses.push(op === "in" ? `${qcol} = ANY(${arr})` : `${qcol} <> ALL(${arr})`);
            }
          }
          else if (op === "gt") clauses.push(`${numericTerm(col)} > ${p.add(Number(operand), NUMBER)}`);
          else if (op === "lt") clauses.push(`${numericTerm(col)} < ${p.add(Number(operand), NUMBER)}`);
          else if (op === "is_null") {
            // A REAL column never equals '' in SQLite (and cannot hold '' in Postgres).
            if (kind === "real") clauses.push(operand ? `${qcol} IS NULL` : `${qcol} IS NOT NULL`);
            else if (operand) clauses.push(`(${qcol} IS NULL OR ${qcol} = '')`);
            else clauses.push(`(${qcol} IS NOT NULL AND ${qcol} != '')`);
          }
        }
      } else {
        clauses.push(`${qcol} = ${value(val)}`);
      }
    }
  }

  return clauses;
}

// ---------------------------------------------------------------------------
// Count every tree step in a single statement without materializing lists of IDs.
export async function countJobsForEach(filterSets: Array<Record<string, FilterValue>>): Promise<number[]> {
  if (filterSets.length === 0) return [];
  const p = new Params();
  const cols = filterSets.map((filters, i) => {
    const where = _buildWhere({ filters }, p).join(" AND ") || "TRUE";
    return `count(DISTINCT job_key) FILTER (WHERE ${where})::int AS s${i}`;
  });
  const row = await one(`SELECT ${cols.join(", ")} FROM jobs`, p);
  return filterSets.map((_, i) => Number(row[`s${i}`]));
}

// ---------------------------------------------------------------------------
// SQL helpers
// ---------------------------------------------------------------------------

// Columns come only from the jobs column list (getColumnNames); double quotes
// keep their camelCase (Postgres folds unquoted identifiers to lower case).
function quoteCol(col: string): string {
  return `"${col.replace(/"/g, '""')}"`;
}

// SQLite: text compares bytewise (BINARY collation), i.e. Postgres "C".
function sortKey(col: string): string {
  return getColumnKind(col) === "real" ? quoteCol(col) : `${quoteCol(col)} COLLATE "C"`;
}

// SQLite: NULL sorts first ascending and last descending.
function orderTerm(col: string, dir: "ASC" | "DESC"): string {
  return `${sortKey(col)} ${dir} ${dir === "ASC" ? "NULLS FIRST" : "NULLS LAST"}`;
}

// Escape only the supplied text. The operators add their own wildcards.
function literalPattern(value: unknown): string {
  return String(value).replace(/[!%_]/g, "!$&");
}

// Match a REAL operand using SQLite's text representation.
function likeTerm(col: string): string {
  const term = getColumnKind(col) === "real" ? sqliteRealTextSql(quoteCol(col)) : quoteCol(col);
  return `${term} COLLATE "C"`;
}

// SQLite: CAST(text AS REAL) takes the longest numeric prefix, else 0.0.
function numericTerm(col: string): string {
  const c = quoteCol(col);
  if (getColumnKind(col) === "real") return c;
  return (
    `(CASE WHEN ${c} IS NULL THEN NULL ELSE COALESCE(CAST(substring(${c} FROM ` +
    `'^[ \\t\\n\\r\\f\\v]*([-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][-+]?[0-9]+)?)') AS double precision), 0.0) END)`
  );
}

// SQLite renders a REAL as text with "%!.15g": 15 significant digits, ".0" on
// integral values, exponent form below 1e-4 and from 1e15. float8::numeric
// rounds to the same 15 digits (DBL_DIG).
function sqliteRealTextSql(c: string): string {
  const n = `(${c})::numeric`;
  const e = `floor(log(abs(${n})))::int`;
  const dot = (t: string) => `(CASE WHEN strpos(${t}, '.') > 0 THEN ${t} ELSE ${t} || '.0' END)`;
  return (
    `(CASE WHEN ${c} IS NULL THEN NULL WHEN ${c} = 0 THEN '0.0' ` +
    `WHEN ${e} BETWEEN -4 AND 14 THEN ${dot(`${n}::text`)} ` +
    `ELSE ${dot(`trim_scale(${n} / 10::numeric ^ ${e})::text`)} || 'e' || (CASE WHEN ${e} < 0 THEN '-' ELSE '+' END) || ` +
    `(CASE WHEN abs(${e}) < 10 THEN '0' ELSE '' END) || abs(${e})::text END)`
  );
}

// ---------------------------------------------------------------------------
// Bound values. better-sqlite3 validated values when a statement ran; Params
// does the same, so a request that never reaches the database behaves alike.
// ---------------------------------------------------------------------------

type Slot =
  | { kind: "value"; col: ColumnKind } // compared with a column by =, !=
  | { kind: "list"; col: ColumnKind } // IN / NOT IN list, bound as one array literal
  | { kind: "pattern" } // LIKE pattern (already a string)
  | { kind: "number" } // gt/lt operand (already Number()-ed)
  | { kind: "limit" }
  | { kind: "offset" };

const PATTERN: Slot = { kind: "pattern" };
const NUMBER: Slot = { kind: "number" };
const LIMIT: Slot = { kind: "limit" };
const OFFSET: Slot = { kind: "offset" };

class Params {
  private slots: Array<{ slot: Slot; value: unknown }> = [];

  add(value: unknown, slot: Slot): string {
    this.slots.push({ slot, value });
    return `$${this.slots.length}`;
  }

  /** A copy that continues the numbering (same WHERE values + page values). */
  fork(): Params {
    const copy = new Params();
    copy.slots = [...this.slots];
    return copy;
  }

  values(): unknown[] {
    return this.slots.map(({ slot, value }) => bindValue(slot, value));
  }
}

function bindValue(slot: Slot, v: unknown): unknown {
  switch (slot.kind) {
    case "pattern": // SQLite's LIKE reads the pattern only up to a NUL; Postgres text cannot hold one
      return typeof v === "string" ? v.split("\u0000")[0] : v;
    case "number": // SQLite: NaN binds as NULL, so the comparison matches nothing
      return Number.isNaN(v) ? null : v;
    case "limit": { // SQLite: a negative LIMIT means no limit (Postgres: LIMIT NULL)
      const n = sqliteInteger(v);
      return n < 0 ? null : n;
    }
    case "offset": { // SQLite: a negative OFFSET counts as 0
      const n = sqliteInteger(v);
      return n < 0 ? 0 : n;
    }
    case "value":
      return comparable(v, slot.col);
    case "list":
      return arrayLiteral((v as unknown[]).map((x) => comparable(x, slot.col)));
  }
}

const NUMERIC_TEXT = /^[ \t\n\v\f\r]*[-+]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][-+]?[0-9]+)?[ \t\n\v\f\r]*$/;

// A filter value as SQLite compared it with a column of this kind:
//  - a JS number binds as REAL, so a TEXT column compares SQLite's text for it ("62302.0");
//  - against a REAL column, numeric text compares as a number (out-of-range text such as
//    "1e400" becomes ±Infinity, as in SQLite) and other text never matches ('NaN' equals
//    no stored value);
//  - text containing NUL equals no stored value (Postgres text cannot hold NUL, so it is
//    bound with U+FFFF in its place);
//  - NaN binds as NULL; objects and multi-value arrays are rejected; a
//    one-value array counts as its value (better-sqlite3 spread array arguments).
function comparable(v: unknown, col: ColumnKind): string | number | null {
  if (Array.isArray(v) && v.length === 1) v = v[0];
  if (v === null) return null;
  if (typeof v === "boolean") v = v ? "TRUE" : "FALSE";
  if (typeof v === "string") {
    if (col === "real") return NUMERIC_TEXT.test(v) ? Number(v) : "NaN";
    return v.includes("\u0000") ? v.replace(/\u0000/g, "￿") : v;
  }
  if (typeof v === "number") {
    if (Number.isNaN(v)) return null;
    return col === "text" ? sqliteRealText(v) : v;
  }
  throw new TypeError("Filter values must be strings, numbers or null");
}

// SQLite raises "datatype mismatch" unless LIMIT/OFFSET is a 64-bit integer (or integer text).
function sqliteInteger(v: unknown): number {
  if (Array.isArray(v) && v.length === 1) v = v[0];
  const n = typeof v === "number" ? v : typeof v === "string" && NUMERIC_TEXT.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || Math.abs(n) >= 2 ** 63) throw new RangeError("LIMIT and OFFSET must be integers");
  return n;
}

// SQLite's "%!.15g" text for a REAL: 15 significant digits rounded half up, ".0"
// on integral values, exponent form below 1e-4 and from 1e15 ("1.0e+21").
function sqliteRealText(n: number): string {
  if (n === 0) return "0.0";
  const [m, e] = n.toExponential(14).split("e");
  const exp = Number(e);
  const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, ".0") : `${s}.0`);
  if (exp < -4 || exp >= 15) return `${trim(m)}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  return trim(n.toFixed(14 - exp));
}

// Postgres array literal; the column-typed cast in the SQL parses it.
function arrayLiteral(items: Array<string | number | null>): string {
  return `{${items.map((x) => (x === null ? "NULL" : `"${String(x).replace(/[\\"]/g, "\\$&")}"`)).join(",")}}`;
}

async function all(sql: string, p: Params): Promise<Record<string, unknown>[]> {
  const { rows } = await getDb().query(sql, p.values());
  return rows;
}

async function one(sql: string, p: Params): Promise<Record<string, unknown>> {
  return (await all(sql, p))[0];
}
