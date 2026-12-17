import {
  LICENSE_DEGREE_ALL,
  LICENSE_DEGREE_GRADUATE,
  LICENSE_DEGREE_UNDERGRADUATE,
  LICENSE_NON_DEGREE,
} from "./domain_filters.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { QueryTypes, type Sequelize, type Transaction } from "sequelize";
import columns from "./columns.json" with { type: "json" };
import states from "./states.json" with { type: "json" };
import { getStateGlossary, type StateGlossary } from "./state_glossary.js";

interface Dataset {
  glossary: StateGlossary;
  query(
    sql: string,
    values?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[] }>;
}
const context = new AsyncLocalStorage<Dataset>();
export function dataset() {
  const scope = context.getStore();
  if (!scope) throw new Error("Missing workflow run scope");
  return scope;
}
export const getDb = dataset;
export const getColumnNames = () => [
  ...Object.values(columns).flat(),
  "sourceRecordId",
  "licenseDegreeStatus",
  "licenseDegreeBand",
];
export type ColumnKind = "text" | "real";
export const getColumnKind = (key: string): ColumnKind =>
  ["fleschKincaidGrade", "validationScore"].includes(key) ? "real" : "text";

// Identifiers come exclusively from the installed partner field contract.
function projection(alias: string, key: string) {
  if (key === "uniqueId") return 'substr(j.identity, 3) AS "uniqueId"';
  // All analyzer operations use the occupational definition. The raw license
  // requirement remains available on the underlying package record.
  if (key === "isLicenseRequired")
    return `upper(j.data->>'occupationalLicense') AS source_license`;
  if (key === "isDegreeAbsolutelyRequired")
    return `upper(j.data->>'isDegreeAbsolutelyRequired') AS source_degree`;
  if (key === "mandatoryDegreeLevel")
    return `nullif(j.data->>'mandatoryDegreeLevel', '') AS source_degree_level`;
  if (key === "findingStatus") return `f.data->>'status' AS "findingStatus"`;
  if (key === "reasoning")
    return `CASE WHEN f.data->>'status'='unknown'
    THEN 'Needs review: ' || coalesce(nullif(f.data->>'reasoning', ''), 'Research is incomplete or unverified.')
    ELSE f.data->>'reasoning' END AS "reasoning"`;
  const value = `${alias}.data->>'${key}'`,
    type = `jsonb_typeof(${alias}.data->'${key}')`;
  const expression =
    getColumnKind(key) === "real"
      ? `CASE WHEN ${type}='number' THEN (${value})::double precision END`
      : `CASE WHEN ${type}='boolean' THEN upper(${value}) ELSE NULLIF(${value}, '') END`;
  return `${expression} AS "${key}"`;
}
const fields = Object.entries(columns)
  .flatMap(([type, keys]) =>
    keys.map((key) =>
      projection({ job: "j", finding: "f", comparison: "l" }[type]!, key),
    ),
  )
  .join(", ");

// Workflow levels replace their parent and have their own identity. Source
// codes are opaque, including codes containing "-level".
export async function withDataset<T>(
  db: Sequelize,
  transaction: Transaction,
  groupId: number,
  runId: string,
  stage: string | null,
  work: () => Promise<T>,
  signal?: AbortSignal,
) {
  const scope = [groupId, runId, !!stage];
  const jurisdiction = await db.query<{ name: string }>(
    `SELECT DISTINCT nullif(trim(split_part(data->>'jurisdiction', ',', 1)), '') AS name
     FROM yp_live_workflow_records WHERE "groupId"=$1 AND "runId"=$2 AND $3 AND "recordType"='job'
     AND nullif(trim(data->>'jurisdiction'),'') IS NOT NULL LIMIT 2`,
    { bind: scope, type: QueryTypes.SELECT, transaction },
  );
  const name =
    jurisdiction.length === 1
      ? jurisdiction[0].name
      : jurisdiction.length
        ? "Multiple jurisdictions"
        : "Workflow";
  const state = states.find(
    (s) =>
      s.name.toLowerCase() === name?.toLowerCase() ||
      s.code === name?.toUpperCase(),
  );
  const glossary = getStateGlossary(
    state?.code ?? "WORKFLOW",
    state?.name ?? name ?? "Workflow",
  );
  return context.run(
    {
      glossary,
      async query(sql, values = []) {
        // Let a statement already running finish, but skip the next one
        // (e.g. fetching the page after counting a cancelled search).
        signal?.throwIfAborted();
        const n = values.length;
        const relation = `WITH run_records AS MATERIALIZED (
      SELECT "recordId", "parentRecordId", "recordType", identity, data FROM yp_live_workflow_records
      WHERE "groupId"=$${n + 1} AND "runId"=$${n + 2} AND $${n + 3}
    ), findings AS MATERIALIZED (
      SELECT * FROM run_records WHERE "recordType"='finding'
    ), comparisons AS MATERIALIZED (
      SELECT *, lower(coalesce(nullif(trim(data->>'skillsFirstLicenceType'), ''),
        nullif(trim(data->>'licenseType'), ''))) AS license_type
      FROM run_records WHERE "recordType"='comparison'
    ), base AS (
      SELECT row_number() OVER (ORDER BY (j.data->>'_ordinal')::int, (l.data->>'_ordinal')::int, (f.data->>'_ordinal')::int) AS row_id,
        j.identity AS job_key, j."recordId" AS "sourceRecordId", ${fields},
        lower(trim(split_part(j.data->>'jurisdiction', ',', 1))) IN ('new jersey', 'nj')
          AND coalesce(l.license_type, lower(trim(j.data->>'licenseType'))) =
            'instructional certificate' AS nj_instructional
      FROM run_records j
      LEFT JOIN findings f ON f."parentRecordId"=j."recordId"
      LEFT JOIN comparisons l ON l."parentRecordId"=j."recordId"
        -- Only legacy untyped comparisons can match an unidentified license.
        -- Other comparisons remain available in the source record's evidence.
        AND (l.license_type IS NULL
          OR l.license_type = lower(trim(j.data->>'licenseType')))
      WHERE j."recordType"='job'
    ), banded AS (
      SELECT base.*,
        CASE
          WHEN "combinedManualDR" = ANY($${n + 6}::text[]) THEN 'undergraduate'
          WHEN "combinedManualDR" = ANY($${n + 7}::text[]) THEN 'graduate'
          WHEN "combinedManualDR" = 'Higher Education Degree'
            THEN CASE WHEN nj_instructional THEN 'undergraduate' ELSE 'unspecified' END
        END AS candidate_band
      FROM base
    ), reconciled AS (
      SELECT banded.*,
        bool_or(error IS NULL AND coalesce(trim("jobTitleLegal"), '') <> '') OVER by_job AS has_legal_finding,
        min(source_license) FILTER (WHERE error IS NULL) OVER by_job IS DISTINCT FROM
          max(source_license) FILTER (WHERE error IS NULL) OVER by_job AS license_conflict,
        min(source_degree) FILTER (WHERE error IS NULL) OVER by_job IS DISTINCT FROM
          max(source_degree) FILTER (WHERE error IS NULL) OVER by_job AS degree_conflict,
        min(source_degree_level) FILTER (WHERE error IS NULL AND source_degree='TRUE') OVER by_job IS DISTINCT FROM
          max(source_degree_level) FILTER (WHERE error IS NULL AND source_degree='TRUE') OVER by_job AS level_conflict,
        min(candidate_band) FILTER (WHERE error IS NULL AND source_license='TRUE') OVER by_job AS first_band,
        max(candidate_band) FILTER (WHERE error IS NULL AND source_license='TRUE') OVER by_job AS last_band,
        CASE
          WHEN bool_or("wvuVsDeepresearchManualReview"='TRUE')
            FILTER (WHERE error IS NULL AND source_license='TRUE') OVER by_job THEN 'unresolved'
          WHEN bool_and(coalesce("combinedManualDR" = ANY($${n + 4}::text[]), false))
            FILTER (WHERE error IS NULL AND source_license='TRUE') OVER by_job THEN 'required'
          WHEN bool_and(coalesce("combinedManualDR" = ANY($${n + 5}::text[]), false))
            FILTER (WHERE error IS NULL AND source_license='TRUE') OVER by_job THEN 'not_required'
          ELSE 'unresolved'
        END AS comparison_status
      FROM banded WINDOW by_job AS (PARTITION BY job_key)
    ), resolved AS (
      SELECT reconciled.*,
        CASE WHEN error IS NULL AND NOT license_conflict AND source_license='TRUE'
          THEN comparison_status ELSE 'unresolved' END AS "licenseDegreeStatus"
      FROM reconciled
    ), classified AS (
      SELECT resolved.*,
        CASE WHEN "licenseDegreeStatus"='required' THEN
          CASE WHEN first_band=last_band THEN first_band ELSE 'conflicting' END
        END AS "licenseDegreeBand"
      FROM resolved
    ), jobs AS (
      -- Keep decisions on their own source rows and suppress disagreements
      -- before applying any selection, including a text search or drill-down.
      SELECT classified.*,
        CASE WHEN NOT license_conflict THEN source_license END AS "isLicenseRequired",
        CASE WHEN NOT degree_conflict THEN source_degree END AS "isDegreeAbsolutelyRequired",
        CASE WHEN NOT degree_conflict AND NOT level_conflict THEN source_degree_level END AS "mandatoryDegreeLevel"
      FROM classified
    ), source_jobs AS (
      SELECT classified.*, source_license AS "isLicenseRequired",
        source_degree AS "isDegreeAbsolutelyRequired",
        source_degree_level AS "mandatoryDegreeLevel"
      FROM classified
    )`;
        const rows = await db.query<Record<string, unknown>>(
          relation + " " + sql,
          {
            bind: [
              ...values,
              ...scope,
              LICENSE_DEGREE_ALL,
              LICENSE_NON_DEGREE,
              LICENSE_DEGREE_UNDERGRADUATE,
              LICENSE_DEGREE_GRADUATE,
            ],
            type: QueryTypes.SELECT,
            transaction,
          },
        );
        return { rows };
      },
    },
    work,
  );
}

export async function getRowCount() {
  return Number(
    (await dataset().query("SELECT count(*) AS n FROM jobs")).rows[0].n,
  );
}
export async function getStatus() {
  const fields = [
    "isDegreeAbsolutelyRequired",
    "isLicenseRequired",
    "jobTitleLegal",
  ];
  const counts = fields.map(
    (key) =>
      `count(DISTINCT job_key) FILTER (WHERE error IS NULL AND "${key}" IS NOT NULL)::int AS "${key}"`,
  );
  // Coverage for hidden barriers must come from the very same licensed
  // jobs as the conclusion. A comparison by itself may still be unresolved.
  const licensed = `error IS NULL AND "isLicenseRequired"='TRUE'`;
  const resolved = `${licensed} AND "licenseDegreeStatus" IN ('required','not_required')`;
  // A recorded title remains inspectable even if its review failed. Only
  // verified findings with a matching license decision support the headline.
  const verified = `error IS NULL AND "jobTitleLegal" IS NOT NULL
    AND "findingStatus"='known' AND "sourceUrl" IS NOT NULL AND "evidenceQuote" IS NOT NULL`;
  for (const [key, where] of Object.entries({
    verifiedLegalFinding: verified,
    verifiedLegalWithLicenseDecision: `${verified} AND "isLicenseRequired" IN ('TRUE','FALSE')`,
    verifiedLegalNoLicense: `${verified} AND "isLicenseRequired"='FALSE'`,
    combinedManualDR: resolved,
    licensedWithDegreeDecision: `${licensed} AND "isDegreeAbsolutelyRequired" IN ('TRUE','FALSE')`,
    resolvedHiddenComparison: `${resolved} AND "isDegreeAbsolutelyRequired"='FALSE'`,
    resolvedMandatoryComparison: `${resolved} AND "isDegreeAbsolutelyRequired"='TRUE'`,
  }))
    counts.push(
      `count(DISTINCT job_key) FILTER (WHERE ${where})::int AS "${key}"`,
    );
  const {
    rows: [result],
  } = await dataset().query(`SELECT count(*)::int AS rows,
    count(DISTINCT job_key)::int AS unique_titles,
    coalesce(bool_and(
      nullif(trim("degreeRequirementExplanation"), '') IS NOT NULL
      AND NOT degree_conflict AND "isDegreeAbsolutelyRequired" IS NULL AND "unverifiedDegreeDecision" IS NULL
      AND "isDegreeMandatory" IS DISTINCT FROM 'TRUE'
      AND "needsCollegeDegree" IS DISTINCT FROM 'TRUE' AND "maximumDegreeRequirement" IS NULL
      AND "educationRequirements" IS NULL
    ) FILTER (WHERE error IS NULL), false) AS "noMandatoryDegreeIdentified",
    ${counts.join(", ")} FROM jobs`);
  const { rows, unique_titles, noMandatoryDegreeIdentified, ...coverage } =
    result;
  const { glossary } = dataset();
  return {
    status: "ok",
    rows,
    unique_titles,
    noMandatoryDegreeIdentified,
    coverage,
    columns: getColumnNames().length,
    dataset_state: glossary.code,
    dataset_state_name: glossary.name,
    glossary,
  };
}
