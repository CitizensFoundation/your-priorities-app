import type { StateGlossary } from "./stateCopy";

export interface QueryResult {
  status: string;
  total: number;
  unique_titles?: number;
  columns: string[] | null;
  rows: Array<Record<string, unknown>> | null;
  aggregation_result: unknown;
  has_more?: boolean;
  error: string | null;
}

export type ResearchAreaKey =
  | "job_description_analysis"
  | "occupational_license_analysis"
  | "legal_research_analysis";

export const RESEARCH_AREAS: {
  key: ResearchAreaKey;
  icon: string;
  color: string;
  bgColor: string;
  borderColor: string;
}[] = [
  {
    key: "job_description_analysis",
    icon: "🎓",
    color: "text-blue-700",
    bgColor: "bg-blue-50",
    borderColor: "border-blue-300",
  },
  {
    key: "occupational_license_analysis",
    icon: "📜",
    color: "text-emerald-700",
    bgColor: "bg-emerald-50",
    borderColor: "border-emerald-300",
  },
  {
    key: "legal_research_analysis",
    icon: "⚖️",
    color: "text-amber-700",
    bgColor: "bg-amber-50",
    borderColor: "border-amber-300",
  },
];

// The server resolves one completed stage under the run lock for each
// response. Never mix a later stage's rows with an earlier stage's counts.
let stageStamp: string | null = null;
let refreshing = false;
function checkStage(response: Response) {
  const stamp = response.headers.get("X-Workflow-Stage");
  if (!stamp) return;
  stageStamp ??= stamp;
  if (stageStamp !== stamp && !refreshing) {
    refreshing = true;
    window.location.reload();
  }
}

// Retry helper for transient backend failures: a function cold start,
// or the database waking up or dropping a connection (the API answers 503 when
// the database is unavailable). We retry on 5xx / network errors with linear
// backoff so the UI shows its loading state instead of an error toast.
async function fetchWithRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  attempts = 5,
): Promise<Response> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(input, init);
      checkStage(res);
      if (refreshing) throw new Error("Refreshing workflow results");
      if (res.ok || res.status < 500 || i === attempts - 1) return res;
    } catch (e) {
      if (refreshing || init?.signal?.aborted) throw e;
      lastErr = e;
      if (i === attempts - 1) throw e;
    }
    // 1s, 2s, 3s, 4s — total ≤ 10s across 5 attempts, covers typical cold-start.
    await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
  }
  throw lastErr ?? new Error("fetchWithRetry: exhausted retries");
}

// Exposed so other UI modules (stateCopy) can reuse the
// same cold-start retry semantics for their direct /api/* fetches.
export { fetchWithRetry };

export async function getStatus(): Promise<{
  status: string;
  rows: number;
  columns: number;
  unique_titles: number;
  noMandatoryDegreeIdentified?: boolean;
  dataset_state?: string;
  dataset_state_name?: string;
  glossary?: StateGlossary;
  coverage?: Record<string, number>;
}> {
  const res = await fetchWithRetry("./status");
  if (!res.ok) throw new Error(`Workflow request failed (${res.status})`);
  return res.json();
}

export async function queryData(params: {
  action: string;
  filters?: Record<string, unknown>;
  columns?: string[] | string;
  sort?: string;
  sort_direction?: string;
  limit?: number;
  offset?: number;
  free_text?: string;
  value_search?: string;
  aggregation?: string;
  aggregation_column?: string;
  group_by?: string;
  dedupe?: boolean | "source";
}, signal?: AbortSignal): Promise<QueryResult> {
  // params.filters may carry nested operator objects (eq/contains/in/etc.);
  // these pass through to /api/query unchanged. Type widened to `unknown` so
  // callers can construct rich filter shapes without fighting the type.
  const withDedupe = { dedupe: true, ...params };
  const res = await fetchWithRetry("./query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(withDedupe),
    signal,
  });
  if (!res.ok) throw new Error(`Query API error: ${res.status}`);
  const result = await res.json() as QueryResult;
  if (result.status !== "ok") throw new Error(result.error ?? "Invalid query response");
  return result;
}

export const PRESET_VIEWS = {
  reform_targets: {
    label: "Reform Targets",
    description: "Degree required + not yet revised under earlier reforms",
    filters: { needsCollegeDegree: "TRUE", cscRevised: "FALSE" },
    columns: [
      "titleCode", "name", "mainCategory",
      "maximumDegreeRequirement", "isDegreeAbsolutelyRequired",
      "substitutionPossible", "isLicenseRequired", "readabilityLevel",
    ],
  },
  absolutely_required: {
    label: "Absolutely Required (No Alternatives)",
    description: "Degree is absolutely required with no alternative path",
    filters: { isDegreeAbsolutelyRequired: "TRUE", substitutionPossible: "FALSE" },
    columns: [
      "titleCode", "name", "mainCategory",
      "maximumDegreeRequirement", "isDegreeAbsolutelyRequired",
      "substitutionPossible", "educationRequirements",
      "barriersToNonDegreeApplicants",
    ],
  },
  hidden_license_barriers: {
    label: "Hidden License Barriers",
    description: "The license requires a degree even though the description allows a non-degree path",
    filters: { error: { is_null: true }, isLicenseRequired: "TRUE", licenseDegreeStatus: "required", isDegreeAbsolutelyRequired: "FALSE" },
    columns: [
      "titleCode", "name", "mainCategory",
      "licenseType", "issuingAuthority",
      "licenseDegreeStatus", "isDegreeAbsolutelyRequired",
    ],
  },
  licensed_jobs: {
    label: "All Licensed",
    description: "All jobs requiring professional licenses",
    filters: { isLicenseRequired: "TRUE" },
    columns: [
      "titleCode", "name", "mainCategory",
      "licenseType", "issuingAuthority",
      "includesDegreeRequirement", "maximumDegreeRequirement",
    ],
  },
  contradictions: {
    label: "Contradictions",
    description: "Degree 'absolutely required' but substitution 'possible'",
    filters: { isDegreeAbsolutelyRequired: "TRUE", substitutionPossible: "TRUE" },
    columns: [
      "titleCode", "name", "mainCategory",
      "isDegreeAbsolutelyRequired", "substitutionPossible",
      "degreeRequirementExplanation",
    ],
  },
  csc_revised: {
    label: "Already Revised",
    description: "Already revised under earlier reforms",
    filters: { cscRevised: "TRUE" },
    columns: [
      "titleCode", "name", "mainCategory",
      "maximumDegreeRequirement", "isDegreeAbsolutelyRequired", "substitutionPossible",
    ],
  },
  all_jobs: {
    label: "All Jobs",
    description: "One row per source record",
    filters: {},
    columns: [
      "titleCode", "name", "error", "sourceRecordId", "mainCategory", "subCategory",
      "needsCollegeDegree", "maximumDegreeRequirement",
      "isDegreeAbsolutelyRequired", "isDegreeDesirable", "isLicenseRequired",
    ],
  },
} as const;

export type PresetKey = keyof typeof PRESET_VIEWS;
