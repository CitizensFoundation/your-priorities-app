import { html, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { AnalyzerElement, styles } from "../elements";
import { fetchWithRetry, queryData, PRESET_VIEWS, type PresetKey, type QueryResult } from "../api";
import ColumnFilterMenu, { VALUE_PAGE_SIZE, type ColumnFilterState } from "./ColumnFilterMenu";
import { describeFixedFilter, optionLabel } from "../filterRegistry";
import { fieldMeaning } from "../glossary";
import { GlossaryHint } from "./GlossaryLink";

const PAGE_SIZE = 50;

const COLUMN_LABELS: Record<string, string> = {
  titleCode: "Code",
  error: "Processing",
  sourceRecordId: "Source record ID",
  name: "Job Title",
  mainCategory: "Category",
  subCategory: "Sub-Category",
  deptCode: "Dept Code",
  deptName: "Department",
  classOfService: "Class of Service",
  needsCollegeDegree: "Needs Degree",
  maximumDegreeRequirement: "Highest Mentioned",
  mandatoryDegreeLevel: "Highest Required",
  findingStatus: "Evidence Status",
  licenseDegreeStatus: "License Degree Evidence",
  licenseDegreeBand: "License Degree Level",
  isDegreeAbsolutelyRequired: "Degree Required",
  isDegreeMandatory: "Mandatory (degrees+creds)",
  isDegreeDesirable: "Degree Desirable",
  hasAlternativeQualifications: "Alternatives",
  substitutionPossible: "Substitution",
  isLicenseRequired: "Occupational License",
  licenseType: "License Type",
  issuingAuthority: "Issuing Authority",
  includesDegreeRequirement: "License Needs Degree",
  readabilityLevel: "Readability",
  fleschKincaidGrade: "FK Grade",
  educationRequirements: "Education Req.",
  barriersToNonDegreeApplicants: "Barriers",
  degreeRequirementExplanation: "Degree Explanation",
};

const DETAIL_SECTIONS: Array<{
  title: string;
  fields: Array<{ key: string; label: string }>;
}> = [
  {
    title: "Job Identity",
    fields: [
      { key: "sourceRecordId", label: "Source record ID" },
      { key: "error", label: "Processing error" },
      { key: "uniqueId", label: "Unique ID" },
      { key: "titleCode", label: "Title Code" },
      { key: "name", label: "Job Title" },
      { key: "variant", label: "Variant" },
      { key: "mainCategory", label: "Category" },
      { key: "subCategory", label: "Sub-Category" },
      { key: "deptCode", label: "Dept Code" },
      { key: "classOfService", label: "Class of Service" },
      { key: "salaryRange", label: "Salary Range" },
      { key: "workWeek", label: "Work Week" },
      { key: "url", label: "Job Spec URL" },
    ],
  },
  {
    title: "Degree Analysis",
    fields: [
      { key: "needsCollegeDegree", label: "Needs College Degree" },
      { key: "maximumDegreeRequirement", label: "Highest Degree Mentioned" },
      { key: "degreeExtractionStatus", label: "Degree Extraction Status" },
      { key: "mandatoryDegreeLevel", label: "Highest Required Degree" },
      { key: "isDegreeAbsolutelyRequired", label: "Degree Absolutely Required" },
      { key: "mandatoryStatus", label: "Mandatory Degree Evidence Status" },
      { key: "unverifiedDegreeDecision", label: "Unverified Degree Answer" },
      { key: "importedMandatoryProposal", label: "Imported proposal for mandatory degree or credential" },
      { key: "importedAbsoluteDegreeProposal", label: "Imported proposal for absolute degree requirement" },
      {
        key: "isDegreeMandatory",
        label: "Mandatory (degrees OR credentials — misleading for degree analysis)",
      },
      { key: "isDegreeDesirable", label: "Degree or Credential Desirable" },
      { key: "degreePreferenceEvidence", label: "Degree preference passages" },
      { key: "hasAlternativeQualifications", label: "Has Alternatives" },
      { key: "alternativeQualifications", label: "Alternative Qualifications" },
      { key: "substitutionPossible", label: "Substitution Possible" },
      { key: "educationRequirements", label: "Education Requirements" },
      { key: "degreeRequirementExplanation", label: "Degree Explanation" },
    ],
  },
  {
    title: "Professional Licensing",
    fields: [
      { key: "isLicenseRequired", label: "Occupational License Required" },
      { key: "licenseStatus", label: "License Evidence Status" },
      { key: "unverifiedLicenseDecision", label: "Unverified License Answer" },
      { key: "licenseDegreeStatus", label: "License Degree Evidence" },
      { key: "licenseType", label: "License Type" },
      { key: "licenseDegreeBand", label: "License Degree Level" },
      { key: "licenseDescription", label: "License Description" },
      { key: "issuingAuthority", label: "Issuing Authority" },
      { key: "includesDegreeRequirement", label: "License Requires Degree" },
    ],
  },
  {
    title: "Barriers & Readability",
    fields: [
      { key: "barriersToNonDegreeApplicants", label: "Barriers" },
      { key: "readabilityLevel", label: "Readability Level" },
      { key: "fleschKincaidGrade", label: "Flesch-Kincaid Grade" },
      { key: "difficultPassages", label: "Difficult Passages" },
    ],
  },
  {
    title: "License Cross-Reference",
    fields: [
      { key: "skillsFirstLicenceType", label: "Skills First License" },
      { key: "matchingWVUProfession", label: "WVU Profession" },
      { key: "wvuEducationRequirement", label: "WVU Education Req." },
      { key: "drEducationRequirement", label: "DR Education Req." },
      { key: "drResultMatchingWVU", label: "DR Matches WVU" },
      { key: "explanationDRvsWVU", label: "DR vs WVU Explanation" },
      { key: "manualMinimumEducationReq", label: "Manual Min. Education" },
      { key: "combinedManualDR", label: "Reconciled education requirement" },
      { key: "wvuVsDeepresearchManualReview", label: "Manual review required" },
      { key: "drVsManualMatching", label: "DR vs Manual Match" },
      { key: "recommendedAction", label: "Recommended Action" },
    ],
  },
  {
    title: "Legal Research",
    fields: [
      { key: "jobTitleLegal", label: "Legal Job Title" },
      { key: "statedDegreeRequirement", label: "Stated Degree Req." },
      { key: "degreeRequirementType", label: "Degree Req. Type" },
      { key: "typeOfOfficialDocument", label: "Document Type" },
      { key: "matchTypeForJobTitle", label: "Match Type" },
      { key: "mandatoryDegreeRequirementStatus", label: "Mandatory Status" },
      { key: "reasoning", label: "Reasoning" },
      { key: "evidenceQuote", label: "Source passage" },
      { key: "sourceUrl", label: "Source URL" },
    ],
  },
];

export function shortLabel(col: string): string {
  return COLUMN_LABELS[col] || col;
}

function formatCategory(val: unknown): string {
  if (!val) return "\u2014";
  return String(val).replace("occp_", "").replace(/_/g, " ");
}

function formatCell(col: string, val: unknown): unknown {
  if (val === null || val === undefined || val === "")
    return html`<span class="text-gray-300">${"\u2014"}</span>`;
  const s = String(val);
  if (col === "error") return html`<span class="font-semibold text-red-700" title=${s ?? ""}>Failed</span>`;
  if (col === "mainCategory" || col === "subCategory")
    return html`<span class="capitalize">${formatCategory(val)}</span>`;
  // Dept code: show the raw code only; we don't have an official NJ CSC
  // department-name mapping to surface a real label.
  if (col === "deptCode") return html`<span>${s}</span>`;
  if (s === "TRUE") return html`<span class="text-green-700 font-medium">Yes</span>`;
  if (s === "FALSE") return html`<span class="text-gray-400">No</span>`;
  if (s.length > 100) return html`<span title=${s ?? ""}>${s.slice(0, 100)}&hellip;</span>`;
  return s;
}

function formatDetailValue(key: string, val: unknown): unknown {
  if (val === null || val === undefined || val === "")
    return html`<span class="text-gray-300">${"\u2014"}</span>`;
  const s = String(val);

  if (key === "degreePreferenceEvidence")
    return s
      .split("\r\n|\r\n")
      .map(
        (passage, i) =>
          html`<blockquote class="whitespace-pre-wrap border-l-2 pl-2 mb-2">${passage}</blockquote>`,
      );
  if (["deptCode", "uniqueId", "titleCode", "sourceRecordId", "quote", "evidenceQuote"].includes(key))
    return html`<span style=${styles({ whiteSpace: "pre-wrap", overflowWrap: "anywhere" })}>${s}</span>`;

  if (["url", "sourceUrl", "sourceLink"].includes(key) && /^https?:\/\//i.test(s)) {
    return html`<a
      href=${s}
      target="_blank"
      rel="noopener noreferrer"
      class="text-blue-600 hover:underline break-all"
    >
      ${s}
    </a>`;
  }
  if (s === "TRUE" || val === true) return html`<span class="text-green-700 font-medium">Yes</span>`;
  if (s === "FALSE" || val === false) return html`<span class="text-gray-400">No</span>`;

  if (
    [
      "alternativeQualifications",
      "educationRequirements",
      "difficultPassages",
      "classification",
      "error",
    ].includes(key) &&
    /\r?\n\|\r?\n/.test(s)
  ) {
    const parts = s.split(/\r?\n\|\r?\n/);
    return html`<ul class="list-disc list-inside space-y-1 whitespace-pre-wrap">
      ${parts.map((p, i) => html`<li>${p}</li>`)}
    </ul>`;
  }
  return html`<span class="whitespace-pre-wrap">${s}</span>`;
}

function JobDetails({ row }: { row: Record<string, unknown> }) {
  return html`<div class="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
    ${DETAIL_SECTIONS.map((section) => {
      const hasData = section.fields.some(
        (f) => row[f.key] !== null && row[f.key] !== undefined && row[f.key] !== "",
      );
      if (!hasData) return null;
      return html`<div class="bg-white rounded-lg border border-gray-200 p-3">
        <h4 class="text-sm font-bold text-gray-700 uppercase tracking-wider mb-3">${section.title}</h4>
        <dl class="space-y-2">
          ${section.fields.map((f) => {
            const val = row[f.key];
            if (val === null || val === undefined || val === "") return null;
            return html`<div>
              <dt class="text-xs font-semibold text-gray-600 flex items-center gap-1.5">
                ${f.label} ${GlossaryHint({ field: f.key })}
              </dt>
              <dd class="text-sm text-gray-900 mt-0.5">${formatDetailValue(f.key, val)}</dd>
            </div>`;
          })}
        </dl>
      </div>`;
    })}
  </div>`;
}

interface RelatedRecord {
  parentRecordId: string | null;
  recordType: string;
  recordId: string;
  data: Record<string, unknown>;
}

function RelatedEvidence({ recordId }: { recordId: string }) {
  return html`<sf-evidence .recordId=${recordId}></sf-evidence>`;
}

@customElement("sf-evidence")
export class SourceEvidence extends AnalyzerElement {
  @property({ attribute: false }) recordId!: string;
  @state() private rows: RelatedRecord[] = [];
  @state() private offset = 0;
  @state() private more = false;
  @state() private error = false;
  @state() private retry = 0;
  private request?: AbortController;
  override disconnectedCallback() {
    this.request?.abort();
    super.disconnectedCallback();
  }
  protected override willUpdate(changed: PropertyValues) {
    if (changed.has("recordId")) {
      this.offset = 0;
      this.rows = [];
    }
    if (!changed.has("recordId") && !changed.has("offset") && !changed.has("retry")) return;
    const { offset, recordId } = this;
    this.request?.abort();
    const controller = (this.request = new AbortController());
    this.error = false;
    this.more = false;
    fetchWithRetry(`../records/${encodeURIComponent(recordId)}?limit=25&offset=${offset}`, {
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error("Evidence unavailable");
        const page = (await r.json()) as { related: RelatedRecord[]; more: boolean };
        if (controller.signal.aborted) return;
        this.rows = offset === 0 ? page.related : [...this.rows, ...page.related];
        this.more = page.more;
      })
      .catch(() => {
        if (!controller.signal.aborted) this.error = true;
      });
  }
  protected override render() {
    const { rows, offset, more, error, retry, recordId } = this;
    const fieldsFor = (section: string) => DETAIL_SECTIONS.find((item) => item.title === section)!.fields;
    const groups: Array<[string, string, Array<{ key: string; label: string }>]> = [
      [
        "finding",
        "Legal findings",
        [...fieldsFor("Legal Research"), { key: "status", label: "Evidence status" }],
      ],
      [
        "citation",
        "Citations",
        [
          { key: "url", label: "Source URL" },
          { key: "quote", label: "Quoted passage" },
          { key: "retrievedAt", label: "Retrieved" },
        ],
      ],
      [
        "comparison",
        "License comparisons",
        [
          ...fieldsFor("License Cross-Reference"),
          { key: "sourceLink", label: "Source URL" },
          { key: "notesLegal", label: "Notes" },
        ],
      ],
    ];
    const byParent = new Map<string, RelatedRecord[]>();
    for (const row of rows) {
      if (!row.parentRecordId) continue;
      const children = byParent.get(row.parentRecordId) ?? [];
      children.push(row);
      byParent.set(row.parentRecordId, children);
    }
    const evidenceFor = (id: string) =>
      html`<div data-evidence-for=${id}>
        ${groups.map(([type, title, fields]) => {
          const items = byParent.get(id)?.filter((r) => r.recordType === type) ?? [];
          if (!items.length) return null;
          return html`<section class="mt-3 bg-white rounded-lg border border-gray-200 p-3">
            <h4 class="text-sm font-bold text-gray-700 uppercase tracking-wider">${title}</h4>
            ${items.map(
              (item, i) =>
                html`<details class="mt-2">
                  <summary class="cursor-pointer text-sm">${title} · ${i + 1}</summary>
                  <dl>
                    ${fields
                      .filter((f) => item.data[f.key] != null && item.data[f.key] !== "")
                      .map(
                        (f) =>
                          html`<div class="mt-2">
                            <dt class="text-xs font-semibold">${f.label}</dt>
                            <dd class="text-sm">${formatDetailValue(f.key, item.data[f.key])}</dd>
                          </div>`,
                      )}
                  </dl>
                </details>`,
            )}
          </section>`;
        })}
      </div>`;
    return html`
      ${evidenceFor(recordId)}
      ${rows
        .filter((r) => r.recordType === "job")
        .map(
          (source) =>
            html`<details data-source-record=${source.recordId} class="mt-3 rounded-lg border p-3">
              <summary class="cursor-pointer text-sm font-semibold mb-2">
                Additional source row · ${source.recordId}${source.data.error ? " · Failed" : ""}
              </summary>
              ${JobDetails({
                row: {
                  ...source.data,
                  sourceRecordId: source.recordId,
                  isLicenseRequired: source.data.occupationalLicense,
                },
              })}
              ${evidenceFor(source.recordId)}
            </details>`,
        )}
      ${more ? html`<button @click=${() => (this.offset = offset + 25)}>Load more evidence</button>` : null}
      ${error ? html`<p role="alert">Couldn’t load the evidence. <button @click=${() => (this.retry = retry + 1)}>Retry</button></p>` : null}
    `;
  }
}
function DetailPanel({
  row,
  columnCount,
  onClose,
}: {
  row: Record<string, unknown>;
  columnCount: number;
  onClose: () => void;
}) {
  const url = typeof row.url === "string" && /^https?:\/\//i.test(row.url) ? row.url : null;

  return html`<tr>
    <td colspan=${columnCount} class="p-0">
      <div
        style=${styles({ width: "100cqw", position: "sticky", left: 0, overflowWrap: "anywhere" })}
        class="bg-slate-50 border-y border-blue-300 px-3 sm:px-5 py-3 sm:py-5"
      >
        <div class="flex items-start justify-between gap-2 mb-3 sm:mb-4">
          <div class="min-w-0">
            <h3 class="text-base sm:text-lg font-bold text-gray-900 break-words">
              [${String(row.titleCode)}] ${String(row.name)}
            </h3>
            ${
              url
                ? html`<a
                    href=${url}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-xs sm:text-sm text-blue-700 hover:underline font-medium break-all"
                  >
                    View original job specification &rarr;
                  </a>`
                : null
            }
          </div>
          <button
            @click=${onClose}
            class="text-gray-400 hover:text-gray-700 text-lg leading-none px-2 shrink-0"
          >
            &times;
          </button>
        </div>

        ${JobDetails({ row })}
        ${typeof row.sourceRecordId === "string" ? RelatedEvidence({ recordId: row.sourceRecordId }) : null}
      </div>
    </td>
  </tr>`;
}

interface DataTableProps {
  externalFilters?: Record<string, unknown> | null;
  externalColumns?: string[] | null;
  externalFreeText?: string;
  externalFilterDisplay?: unknown | null;
  onClearSelection?: () => void;
  /** Hide the preset-view chips (Reform Targets / Selection / Clear …). */
  hidePresets?: boolean;
  /** Reports the current result counts so the narrative can show a live number. */
  onResult?: (total: number | null, uniqueTitles: number | null) => void;
}

const filterOperators: Record<string, string> = {
  eq: "is",
  neq: "is not",
  in: "is one of",
  not_in: "excludes",
  gt: "is greater than",
  lt: "is less than",
  contains: "contains",
  not_contains: "does not contain",
  starts_with: "starts with",
  ends_with: "ends with",
};

function describeFilter(field: string, value: unknown): string {
  if (field === "_noLegalResearchForTitle") return describeFixedFilter(field, value) ?? "";
  const label = shortLabel(field).replace(/([a-z])([A-Z])/g, "$1 $2");
  const ops = value && typeof value === "object" ? Object.entries(value) : [["eq", value] as const];
  return ops
    .map(([op, operand]) => {
      if (op === "is_null") {
        const fixed = describeFixedFilter(field, { is_null: operand });
        if (field === "error" && fixed) return `Job descriptions ${fixed}`;
        return fixed ?? `${label} ${operand ? "is blank" : "has a value"}`;
      }
      const values = Array.isArray(operand) ? operand : [operand];
      if (op === "in" && (!values.length || values.includes("__NONE__")))
        return `No ${label} values selected`;
      return `${label} ${filterOperators[op] ?? op} ${values.map((v) => optionLabel(field, String(v))).join(", ")}`;
    })
    .join(" AND ");
}

function formatFilterLogic(filter: unknown): string {
  if (filter === null || filter === undefined || filter === "") return "";
  if (typeof filter === "string") return filter;
  if (typeof filter !== "object") return String(filter);
  if (Array.isArray(filter)) {
    return filter
      .map((item) => formatFilterLogic(item))
      .filter(Boolean)
      .join(", ");
  }

  const obj = filter as Record<string, unknown>;
  if (Array.isArray(obj._and)) {
    return obj._and
      .map((clause) => formatFilterClause(clause))
      .filter(Boolean)
      .join(" AND ");
  }
  if (Array.isArray(obj._or)) {
    return obj._or
      .map((clause) => formatFilterClause(clause))
      .filter(Boolean)
      .join(" OR ");
  }
  if (obj._not !== undefined) {
    return `NOT ${formatFilterClause(obj._not)}`;
  }

  return Object.entries(obj)
    .map(([field, value]) => describeFilter(field, value))
    .filter(Boolean)
    .join(" AND ");
}

function formatFilterClause(filter: unknown): string {
  const text = formatFilterLogic(filter);
  if (!text) return "";
  return /\s(?:AND|OR)\s/.test(text) ? `(${text})` : text;
}

// Stack a new op-object onto whatever filter already exists at this column.
// Scalar existing values are folded into `eq`; same-op array collisions are
// resolved with set semantics (union for not_in, intersect for in). Different
// ops co-exist — the backend AND's them in _buildWhere.
function mergeFilter(existing: unknown, addition: Record<string, unknown>): Record<string, unknown> {
  if (existing === undefined || existing === null) return addition;
  const out: Record<string, unknown> =
    typeof existing === "object" && !Array.isArray(existing)
      ? { ...(existing as Record<string, unknown>) }
      : { eq: existing };
  for (const [op, val] of Object.entries(addition)) {
    if (op in out) {
      // A conflicting equality or blankness check has an empty intersection.
      // Never replace the drill-down's condition with a wider column filter.
      if (op === "eq" || op === "is_null") {
        if (out[op] !== val) return { in: [] };
      } else if (op === "not_in") {
        out[op] = Array.from(new Set<unknown>([...(out[op] as unknown[]), ...(val as unknown[])]));
      } else if (op === "in") {
        const existingSet = new Set(out[op] as unknown[]);
        out[op] = (val as unknown[]).filter((v) => existingSet.has(v));
      } else {
        out[op] = val;
      }
    } else {
      out[op] = val;
    }
  }
  return out;
}

export default function DataTable(options: DataTableProps) {
  return html`<sf-table .options=${options}></sf-table>`;
}

@customElement("sf-table")
export class ResultsTable extends AnalyzerElement {
  @property({ attribute: false }) options!: DataTableProps;
  @state() private preset: PresetKey | "selection" = "all_jobs";
  @state() private data: QueryResult | null = null;
  @state() private loading = false;
  @state() private queryFailed = false;
  @state() private page = 0;
  @state() private searchText = "";
  @state() private sortCol = "name";
  @state() private sortDir: "asc" | "desc" = "asc";
  @state() private expandedRow: number | null = null;
  @state() private detailData: Record<string, unknown> | null = null;
  @state() private detailFailed = false;
  @state() private selectionFilters: Record<string, unknown> | null = null;
  @state() private selectionColumns: string[] | null = null;
  @state() private selectionFilterDisplay: unknown | null = null;
  @state() private columnFilters: Record<string, ColumnFilterState> = {};
  @state() private openColMenu: string | null = null;
  @state() private colMenuAnchor: DOMRect | null = null;
  @state() private retry = 0;
  @state() private valuePage: { items: string[]; offset: number; hasMore: boolean } | null = null;
  @state() private optionsError: string | null = null;
  private request?: AbortController;
  private valueRequest?: AbortController;
  private valueTimer?: number;
  private detailRequest?: AbortController;
  private searchTimer?: number;
  private lastSearch = "";

  override disconnectedCallback() {
    window.clearTimeout(this.searchTimer);
    window.clearTimeout(this.valueTimer);
    this.request?.abort();
    this.valueRequest?.abort();
    this.detailRequest?.abort();
    super.disconnectedCallback();
  }

  private get view() {
    const { preset, selectionFilters, selectionColumns, selectionFilterDisplay } = this;
    const currentView =
      preset === "selection"
        ? {
            label: "Selection",
            description: "Showing rows matching the selected analysis step",
            filters: selectionFilters ?? {},
            filterDisplay: selectionFilterDisplay ?? selectionFilters ?? {},
            columns: selectionColumns ?? PRESET_VIEWS.all_jobs.columns,
          }
        : {
            ...PRESET_VIEWS[preset],
            filterDisplay: PRESET_VIEWS[preset].filters,
          };

    return currentView;
  }

  // Keep preset and column predicates conjunctive. A value menu omits
  // only its own column edit and keeps the search and sibling predicates.
  private mergedFilters(except?: string): Record<string, unknown> {
    const { view, columnFilters } = this;
    const out: Record<string, unknown> = { ...view.filters };
    for (const [col, f] of Object.entries(columnFilters)) {
      if (col === except) continue;
      if (f.kind === "condition") {
        let addition: Record<string, unknown> | null = null;
        switch (f.op) {
          case "is_empty":
            addition = { is_null: true };
            break;
          case "is_not_empty":
            addition = { is_null: false };
            break;
          case "contains":
            addition = { contains: f.value };
            break;
          case "not_contains":
            addition = { not_contains: f.value };
            break;
          case "starts_with":
            addition = { starts_with: f.value };
            break;
          case "ends_with":
            addition = { ends_with: f.value };
            break;
          case "is_exactly":
            addition = { eq: f.value };
            break;
          case "none":
            continue;
        }
        if (addition) out[col] = mergeFilter(out[col], addition);
      } else {
        out[col] = mergeFilter(out[col], { [f.op === "in" ? "include_values" : "exclude_values"]: f.values });
      }
    }
    return out;
  }
  private async fetchData(signal: AbortSignal) {
    const { preset, view, sortCol, sortDir, page, searchText } = this;
    this.lastSearch = searchText.trim();
    try {
      const params: Record<string, unknown> = {
        action: "query",
        filters: this.mergedFilters(),
        dedupe: preset === "all_jobs" ? "source" : true,
        columns: [...view.columns],
        sort: sortCol,
        sort_direction: sortDir,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      };
      if (searchText.trim()) {
        params.free_text = searchText.trim();
      }
      const result = await queryData(params as Parameters<typeof queryData>[0], signal);
      if (signal.aborted) return;
      this.data = result;
      this.options.onResult?.(result.total ?? 0, result.unique_titles ?? null);
    } catch (e) {
      if (signal.aborted) return;
      this.data = null;
      this.queryFailed = true;
      this.options.onResult?.(null, null);
    } finally {
      if (!signal.aborted) this.loading = false;
    }
  }
  private loadValues(search = "", offset = 0, debounce = false) {
    window.clearTimeout(this.valueTimer);
    this.valueRequest?.abort();
    this.valuePage = null;
    this.optionsError = null;
    const col = this.openColMenu;
    if (!col) return;
    const { signal } = (this.valueRequest = new AbortController());
    const load = async () => {
      try {
        const result = await queryData(
          {
            action: "query",
            aggregation: "distinct_values",
            aggregation_column: col,
            filters: this.mergedFilters(col),
            dedupe: this.preset === "all_jobs" ? "source" : true,
            free_text: this.searchText.trim() || undefined,
            value_search: search.trim() || undefined,
            limit: VALUE_PAGE_SIZE,
            offset,
          },
          signal,
        );
        if (signal.aborted) return;
        const items = ((result.aggregation_result as unknown[]) ?? []).map((v) => String(v ?? ""));
        this.valuePage = { items, offset, hasMore: result.has_more === true };
      } catch {
        if (!signal.aborted) this.optionsError = col;
      }
    };
    if (debounce) this.valueTimer = window.setTimeout(load, 250);
    else void load();
  }

  protected override willUpdate(changed: PropertyValues) {
    const previous = changed.get("options") as DataTableProps | undefined;
    const { externalFilters, externalColumns, externalFilterDisplay, externalFreeText } = this.options;
    const selectionChanged =
      changed.has("options") &&
      (!previous ||
        previous.externalFilters !== externalFilters ||
        previous.externalColumns !== externalColumns ||
        previous.externalFilterDisplay !== externalFilterDisplay ||
        previous.externalFreeText !== externalFreeText);
    if (selectionChanged) {
      this.preset = externalFilters == null ? "all_jobs" : "selection";
      this.selectionFilters = externalFilters ?? null;
      this.selectionColumns = externalColumns ?? null;
      const columns: readonly string[] = this.view.columns;
      if (!columns.includes(this.sortCol)) {
        this.sortCol = columns.includes("name") ? "name" : columns[0] ?? "name";
        this.sortDir = "asc";
      }
      this.selectionFilterDisplay = externalFilterDisplay ?? externalFilters ?? null;
      this.searchText = externalFreeText ?? "";
      this.page = 0;
      this.columnFilters = {};
      this.openColMenu = null;
    }
    const scopeChanged =
      selectionChanged || ["preset", "columnFilters", "searchText"].some((key) => changed.has(key));
    if (scopeChanged) this.openColMenu = null;
    if (scopeChanged || changed.has("openColMenu")) this.loadValues();
    if (!scopeChanged && !["retry", "page", "sortCol", "sortDir"].some((key) => changed.has(key))) return;
    window.clearTimeout(this.searchTimer);
    this.request?.abort();
    this.detailRequest?.abort();
    const { signal } = (this.request = new AbortController());
    this.loading = true;
    this.data = null;
    this.options.onResult?.(null, null);
    this.queryFailed = false;
    this.expandedRow = null;
    this.detailData = null;
    if (this.searchText.trim() !== this.lastSearch) {
      this.searchTimer = window.setTimeout(() => void this.fetchData(signal), 300);
    } else void this.fetchData(signal);
  }

  protected override render() {
    const { isMobile, view, valuePage, optionsError } = this;
    const { onClearSelection, hidePresets } = this.options;
    const {
      preset,
      data,
      loading,
      queryFailed,
      page,
      searchText,
      sortCol,
      sortDir,
      expandedRow,
      detailData,
      detailFailed,
      selectionFilters,
      columnFilters,
      openColMenu,
      colMenuAnchor,
    } = this;
    const handlePresetChange = (key: PresetKey | "selection") => {
      this.preset = key;
      this.page = 0;
      this.searchText = "";
      this.sortCol = "name";
      this.sortDir = "asc";
      this.expandedRow = null;
      this.detailData = null;
      this.columnFilters = {};
      this.openColMenu = null;
    };

    const handleSort = (col: string, dir?: "asc" | "desc") => {
      if (dir) {
        this.sortCol = col;
        this.sortDir = dir;
      } else if (sortCol === col) {
        this.sortDir = sortDir === "asc" ? "desc" : "asc";
      } else {
        this.sortCol = col;
        this.sortDir = "asc";
      }
      this.page = 0;
    };

    const setColumnFilter = (col: string, next: ColumnFilterState | null) => {
      const filters = { ...this.columnFilters };
      if (next === null) delete filters[col];
      else filters[col] = next;
      this.columnFilters = filters;
      this.page = 0;
    };

    const clearAllColumnFilters = () => {
      this.columnFilters = {};
      this.page = 0;
    };

    const closeDetail = () => {
      this.detailRequest?.abort();

      this.expandedRow = null;
      this.detailData = null;
      this.detailFailed = false;
    };

    const loadDetail = async (rowIndex: number, row: Record<string, unknown>) => {
      this.detailRequest?.abort();

      this.expandedRow = rowIndex;
      this.detailData = null;
      this.detailFailed = false;

      const sourceRecordId = row.sourceRecordId;
      if (typeof sourceRecordId !== "string") {
        this.detailFailed = true;
        return;
      }

      const controller = new AbortController();
      this.detailRequest = controller;
      try {
        const result = await queryData(
          {
            action: "query",
            filters: { ...this.mergedFilters(), sourceRecordId },
            dedupe: preset === "all_jobs" ? "source" : true,
            free_text: searchText.trim() || undefined,
            columns: "all",
            limit: 1,
          },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const full = result.rows?.[0];
        if (full?.sourceRecordId !== sourceRecordId) this.detailFailed = true;
        else this.detailData = full;
      } catch {
        if (!controller.signal.aborted) this.detailFailed = true;
      }
    };

    const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;
    const rows = data?.rows || [];

    return html`<div
      class="flex flex-col h-full"
      style=${styles({ background: "var(--paper-0)", fontFamily: "var(--font-sans)" })}
    >
      <div
        class="px-3 sm:px-4 py-2 sm:py-3"
        style=${styles({ background: "var(--paper-1)", borderBottom: "1px solid var(--border-hair)" })}
      >
        ${
          !hidePresets
            ? html`<div class="flex flex-wrap gap-1.5 sm:gap-2 mb-2 sm:mb-3">
                ${
                  preset === "selection"
                    ? html`<span class="inline-flex items-center gap-1">
                        <button
                          class="text-sm px-3 py-1.5 rounded-full border bg-purple-600 text-white border-purple-600 font-medium"
                        >
                          Selection
                        </button>
                        <button
                          @click=${() => {
                            this.selectionFilters = null;
                            this.selectionColumns = null;
                            handlePresetChange("all_jobs");
                            onClearSelection?.();
                          }}
                          class="text-sm px-2 py-1.5 rounded-full border border-gray-400 text-gray-600 hover:bg-red-50 hover:text-red-700 hover:border-red-400 transition font-medium"
                          title="Clear current selection"
                        >
                          &times; Clear
                        </button>
                      </span>`
                    : null
                }
                ${Object.entries(PRESET_VIEWS).map(
                  ([key, v]) =>
                    html`<button
                      @click=${() => handlePresetChange(key as PresetKey)}
                      class=${`text-sm px-3 py-1.5 rounded-full border transition font-medium ${
                        preset === key
                          ? "bg-blue-600 text-white border-blue-600"
                          : "bg-white text-gray-700 border-gray-400 hover:border-blue-500 hover:text-blue-700"
                      }`}
                    >
                      ${v.label}
                    </button>`,
                )}
              </div>`
            : null
        }
        <div class="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
          <input
            type="text"
            .value=${searchText}
            @input=${(e: Event & { target: HTMLInputElement }) => {
              this.searchText = e.target.value;
              this.page = 0;
            }}
            placeholder="Search within view…"
            class="flex-1 min-w-0 text-sm rounded-md px-3 py-2 focus:outline-none"
            style=${styles({ border: "1px solid var(--border-hard)", background: "var(--paper-0)", color: "var(--fg-1)", fontFamily: "var(--font-sans)" })}
          />
          <span
            class="whitespace-nowrap"
            style=${styles({ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--fg-2)", fontWeight: 600 })}
          >
            ${
              !data
                ? "…"
                : preset === "all_jobs"
                  ? `${data.total.toLocaleString()} source ${data.total === 1 ? "row" : "rows"} (${data.unique_titles?.toLocaleString()} unique ${data.unique_titles === 1 ? "job" : "jobs"})`
                  : `${data.total.toLocaleString()} ${data.total === 1 ? "job" : "jobs"}`
            }
          </span>
        </div>
        <p
          class="mt-2"
          style=${styles({ fontFamily: "var(--font-serif)", fontSize: isMobile ? 12 : 13, color: "var(--fg-3)", lineHeight: 1.45 })}
        >
          ${view.description} &middot; ${isMobile ? "Tap" : "Click"} a row to see full details
          ${
            preset === "selection" && selectionFilters && Object.keys(selectionFilters).length > 0
              ? html`<span class="ml-2 text-purple-700 font-medium break-words">
                  ${formatFilterLogic(view.filterDisplay)}
                </span>`
              : null
          }
        </p>
      </div>

      ${
        Object.keys(columnFilters).length > 0
          ? html`<div
              class="flex flex-wrap items-center gap-2 px-4 py-2 bg-amber-50 border-b border-amber-200 text-xs"
            >
              <span class="text-amber-900 font-medium">Column filters:</span>
              ${Object.entries(columnFilters).map(
                ([col, f]) =>
                  html`<span
                    class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-amber-300 text-amber-900"
                  >
                    <span class="font-medium">${shortLabel(col)}</span>
                    <span class="text-amber-700">
                      ${
                        f.kind === "condition"
                          ? f.op === "is_empty"
                            ? " is empty"
                            : f.op === "is_not_empty"
                              ? " is not empty"
                              : ` ${f.op.replace(/_/g, " ")} \u201C${f.value}\u201D`
                          : ` ${f.op === "in" ? "includes" : "excludes"} ${f.values.length} value${f.values.length === 1 ? "" : "s"}`
                      }
                    </span>
                    <button
                      @click=${() => setColumnFilter(col, null)}
                      class="text-amber-700 hover:text-red-700 ml-1"
                      title="Remove this column filter"
                    >
                      &times;
                    </button>
                  </span>`,
              )}
              <button
                @click=${clearAllColumnFilters}
                class="ml-auto text-amber-800 underline hover:text-amber-900"
              >
                Clear all column filters
              </button>
            </div>`
          : null
      }

      <div class="flex-1 overflow-auto" style=${styles({ containerType: "inline-size" })}>
        <table class="min-w-full w-max" style=${styles({ fontFamily: "var(--font-sans)" })}>
          <thead class="sticky top-0 z-10" style=${styles({ background: "var(--paper-1)" })}>
            <tr>
              ${view.columns.map((col) => {
                const colFilter = columnFilters[col] ?? null;
                const isFiltered = colFilter !== null;
                const sortActive = sortCol === col ? sortDir : null;
                return html`<th
                  class="text-left px-3 py-2.5 whitespace-nowrap relative"
                  style=${styles({ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: "var(--tracking-eyebrow)", color: "var(--fg-3)", borderBottom: "1px solid var(--border-hair)" })}
                >
                  <button
                    @click=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
                      const next = openColMenu === col ? null : col;
                      if (next) this.colMenuAnchor = e.currentTarget.getBoundingClientRect();
                      this.openColMenu = next;
                    }}
                    class="flex items-center gap-1 hover:text-blue-700 group"
                    title=${fieldMeaning(col) ?? ""}
                  >
                    <span>${shortLabel(col)}</span>
                    ${
                      sortActive
                        ? html`<span class="text-xs"> ${sortActive === "asc" ? "\u25B2" : "\u25BC"} </span>`
                        : null
                    }
                    ${
                      isFiltered
                        ? html`<svg
                            viewBox="0 0 20 20"
                            fill="currentColor"
                            aria-hidden="true"
                            class="w-3.5 h-3.5 text-amber-600 shrink-0"
                          >
                            <title>Column filter active</title>
                            <path
                              d="M3 4a1 1 0 011-1h12a1 1 0 011 1v1a2 2 0 01-.586 1.414L13 10.414V17a1 1 0 01-1.293.957l-2-1A1 1 0 019 16v-5.586L4.586 6.414A2 2 0 014 5V4z"
                            ></path>
                          </svg>`
                        : null
                    }
                    <span class="text-gray-400 group-hover:text-blue-600 text-xs ml-0.5">${"\u25BE"}</span>
                  </button>
                  ${
                    openColMenu === col
                      ? ColumnFilterMenu({
                          column: col,
                          columnLabel: shortLabel(col),
                          anchor: colMenuAnchor,
                          sortActive,
                          current: colFilter,
                          distinctValues: valuePage?.items ?? null,
                          loadingValues: !valuePage && optionsError !== col,
                          valuesFailed: optionsError === col,
                          offset: valuePage?.offset ?? 0,
                          hasMore: valuePage?.hasMore ?? false,
                          onValues: (text, offset, debounce) => this.loadValues(text, offset, debounce),
                          onSort: (dir) => handleSort(col, dir),
                          onApply: (next) => setColumnFilter(col, next),
                          onClose: () => (this.openColMenu = null),
                        })
                      : null
                  }
                </th>`;
              })}
            </tr>
          </thead>
          <tbody>
            ${
              loading
                ? html`<tr>
                    <td colspan=${view.columns.length} class="text-center py-8 text-gray-500 text-sm">
                      Loading...
                    </td>
                  </tr>`
                : queryFailed
                  ? html`<tr>
                      <td colspan=${view.columns.length} class="text-center py-8">
                        <span role="alert">Couldn’t load the matching jobs. </span>
                        <button type="button" class="underline" @click=${() => (this.retry = this.retry + 1)}>
                          Retry
                        </button>
                      </td>
                    </tr>`
                  : rows.length === 0
                    ? html`<tr>
                        <td colspan=${view.columns.length} class="text-center py-8 text-gray-500 text-sm">
                          No matching jobs found
                        </td>
                      </tr>`
                    : rows.map(
                        (row, i) => html`
                          <tr
                            @click=${() => (expandedRow === i ? closeDetail() : loadDetail(i, row))}
                            class="cursor-pointer transition"
                            style=${styles({ borderBottom: "1px solid var(--border-hair)", background: expandedRow === i ? "var(--paper-1)" : "transparent" })}
                            @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
                              if (expandedRow !== i) e.currentTarget.style.background = "var(--paper-1)";
                            }}
                            @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
                              if (expandedRow !== i) e.currentTarget.style.background = "transparent";
                            }}
                          >
                            ${view.columns.map(
                              (col) =>
                                html`<td
                                  class="px-2.5 sm:px-3 py-2.5 sm:py-3 max-w-[16rem] sm:max-w-xs truncate"
                                  style=${styles({ fontFamily: "var(--font-serif)", fontSize: isMobile ? 12.5 : 13.5, color: "var(--fg-1)" })}
                                >
                                  ${formatCell(col, row[col])}
                                </td>`,
                            )}
                          </tr>
                          ${
                            expandedRow === i
                              ? detailData
                                ? DetailPanel({
                                    columnCount: view.columns.length,
                                    row: detailData,
                                    onClose: closeDetail,
                                  })
                                : html`<tr>
                                    <td colspan=${view.columns.length} class="px-3 py-3">
                                      ${
                                        detailFailed
                                          ? html`<div role="alert">
                                              Couldn’t load the full job details.${" "}
                                              <button class="underline" @click=${() => loadDetail(i, row)}>
                                                Retry details
                                              </button>
                                            </div>`
                                          : html`<span role="status">Loading job details…</span>`
                                      }
                                    </td>
                                  </tr>`
                              : null
                          }
                        `,
                      )
            }
          </tbody>
        </table>
      </div>

      ${
        totalPages > 1
          ? html`<div
              class="bg-white border-t border-gray-300 px-3 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-2"
            >
              <button
                @click=${() => (this.page = Math.max(0, page - 1))}
                ?disabled=${page === 0}
                class="text-xs sm:text-sm px-3 sm:px-4 py-1.5 border border-gray-400 rounded font-medium hover:bg-gray-50 disabled:opacity-30"
              >
                Previous
              </button>
              <span class="text-xs sm:text-sm text-gray-700 font-medium whitespace-nowrap">
                Page ${page + 1} of ${totalPages}
              </span>
              <button
                @click=${() => (this.page = Math.min(totalPages - 1, page + 1))}
                ?disabled=${page >= totalPages - 1}
                class="text-xs sm:text-sm px-3 sm:px-4 py-1.5 border border-gray-400 rounded font-medium hover:bg-gray-50 disabled:opacity-30"
              >
                Next
              </button>
            </div>`
          : null
      }
    </div>`;
  }
}
