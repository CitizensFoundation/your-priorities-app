import { html, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { AnalyzerElement, styles } from "../elements";
import {
  FIELD_META,
  STEP_NOTE,
  STEP_TEMPLATE,
  type NarrToken,
  optionsFor,
  optionLabel,
  fieldClause,
  checkedOptions,
  buildFilters,
  isEditableField,
  describeFixedFilter,
} from "../filterRegistry";
import { AREA_META, SECTION_PLAIN, sectionCovered } from "../editorialCopy";
import { reportNarrative } from "../reportCopy";
import { fillCopy, glossary, loadTree, AnalysisCounts, type Counts, type StateGlossary } from "../stateCopy";
import {
  accent,
  Eyebrow,
  BigNumeral,
  Donut,
  RatioBar,
  StaticChip,
  LockedChip,
  EditableChip,
  Popover,
} from "./bits";
import { GlossaryHint, GlossaryLink } from "./GlossaryLink";
import { SECTION_TERMS } from "../glossary";
import type { AnalysisStep, AnalysisTree } from "../analysisTree";

// ---------------------------------------------------------------------------
// Section layout definitions per area
//
// Layouts stay flat (rows referencing stepIds + parentStepId). At render time
// each section's rows are flattened into entries and folded into a true
// accordion by parentStepId, so nested numbers (e.g. 133 → 122/11 → 92 → …)
// collapse until their parent is clicked.
//
// Labels and subtitles are copy templates (fillCopy in stateCopy.ts): {n:id}
// is a live count, {st}/{agency}/… come from the state glossary.
// ---------------------------------------------------------------------------

interface BarSegment {
  stepId: string;
  label: string;
  color: string;
}

interface HeadlineRow {
  type: "headline";
  stepId: string;
  label: string;
  parentStepId?: string;
  /** Hide the row unless the state glossary has this entry. */
  requires?: keyof StateGlossary;
}

interface BarRow {
  type: "bar";
  segments: BarSegment[];
  parentStepId: string;
}

interface SplitRow {
  type: "split";
  left: { stepId: string; label: string };
  right: { stepId: string; label: string };
  parentStepId?: string;
}

interface GroupRow {
  type: "group";
  headerStepId: string;
  headerLabel: string;
  parentStepId?: string;
  children: SectionRow[];
}

type SectionRow = HeadlineRow | BarRow | SplitRow | GroupRow;

interface SectionDef {
  title: string;
  subtitle?: string;
  rows: SectionRow[];
}

interface AreaLayout {
  sections: SectionDef[];
}

// ---------------------------------------------------------------------------
// DEGREE ANALYSIS layout
// ---------------------------------------------------------------------------

const DEGREE_LAYOUT: AreaLayout = {
  sections: [
    {
      title: "Dataset",
      subtitle: "Only jobs without processing errors contribute to these counts.",
      rows: [
        {
          type: "headline",
          stepId: "deg_1",
          label: "eligible job descriptions[[ (excluding {n?:errors} with processing errors)]]",
        },
      ],
    },
    {
      title: "Mandatory Degree Requirements",
      subtitle:
        "Jobs where a higher education degree (associate's through doctoral) is absolutely required with no alternative path",
      rows: [
        {
          type: "headline",
          stepId: "deg_2",
          label:
            "contained explicit mandatory college or graduate degree requirements[[ — {pct:deg_2/deg_1} of all accessible job descriptions]]",
          parentStepId: "deg_1",
        },
        {
          type: "headline",
          stepId: "deg_2a",
          label: "College degree (associate's or bachelor's)",
          parentStepId: "deg_2",
        },
        {
          type: "headline",
          stepId: "deg_2b",
          label: "Graduate degree (master's or doctoral)",
          parentStepId: "deg_2",
        },
      ],
    },
    {
      title: "College Degree Jobs",
      subtitle:
        "Of the {n:deg_2} with mandatory degree requirements, those requiring specifically an associate's or bachelor's degree — the primary reform target",
      rows: [
        {
          type: "headline",
          stepId: "deg_2a",
          label:
            "required specifically an associate's or bachelor's degree (as opposed to a graduate degree)",
          parentStepId: "deg_2",
        },
        {
          type: "headline",
          stepId: "deg_2a_i",
          label:
            "of those {n:deg_2a}, already revised by {st} {agencyAbbr} as part of earlier reform efforts ({program})",
          parentStepId: "deg_2a",
          requires: "revision_program",
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// LICENSE ANALYSIS layout
// ---------------------------------------------------------------------------

const LICENSE_LAYOUT: AreaLayout = {
  sections: [
    {
      title: "Licensed Jobs",
      subtitle:
        "Counts include commercial driver’s licenses and exclude ordinary driver’s licenses. Only confirmed requirements are counted.",
      rows: [
        {
          type: "headline",
          stepId: "lic_2",
          label:
            "have a confirmed occupational license requirement[[ ({pct:lic_2/total} of accessible jobs)]]",
          parentStepId: "lic_1",
        },
        {
          type: "headline",
          stepId: "lic_2a",
          label: "License + explicit mandatory degree requirement",
          parentStepId: "lic_2",
        },
        {
          type: "headline",
          stepId: "lic_2b",
          label: "License required and the description allows a non-degree path",
          parentStepId: "lic_2",
        },
      ],
    },
    {
      title: "Hidden Degree Barriers",
      subtitle:
        "The descriptions for {n:lic_2b} licensed jobs allow applicants to qualify without a degree. A degree may still be listed as one option.",
      rows: [
        {
          type: "headline",
          stepId: "lic_2b_i",
          label:
            "have a confirmed degree prerequisite for the license despite a non-degree path in the description",
          parentStepId: "lic_2b",
        },
        {
          type: "headline",
          stepId: "lic_2b_i_a",
          label: "Licensing law requires associate's or bachelor's degree",
          parentStepId: "lic_2b_i",
        },
        {
          type: "headline",
          stepId: "lic_2b_i_b",
          label: "Licensing law requires a graduate or professional degree",
          parentStepId: "lic_2b_i",
        },
        {
          type: "headline",
          stepId: "lic_2b_i_unspecified",
          label: "Degree required, level unspecified or conflicting",
          parentStepId: "lic_2b_i",
        },
      ],
    },
    {
      title: "Misleading Language",
      subtitle:
        "Of the {n:lic_2b_i} hidden-barrier jobs, these include language suggesting applicants can meet requirements through alternative means (e.g., work experience) — but licensing laws actually mandate a degree, potentially misleading applicants",
      rows: [
        {
          type: "headline",
          stepId: "lic_2b_i_c",
          label: "include misleading language suggesting alternative qualifications exist",
          parentStepId: "lic_2b_i",
        },
        {
          type: "headline",
          stepId: "lic_2b_i_c_1",
          label: "Licensing law requires associate's or bachelor's",
          parentStepId: "lic_2b_i_c",
        },
        {
          type: "headline",
          stepId: "lic_2b_i_c_2",
          label: "Licensing law requires a graduate or professional degree",
          parentStepId: "lic_2b_i_c",
        },
        {
          type: "headline",
          stepId: "lic_2b_i_c_unspecified",
          label: "Degree required, level unspecified or conflicting",
          parentStepId: "lic_2b_i_c",
        },
      ],
    },
    {
      title: "License + Explicit Degree (Crosswalk)",
      subtitle:
        "Among the {n:lic_2a} jobs with both a license and an explicit degree requirement in the description — how many are actually backed by occupational licensing law?",
      rows: [
        {
          type: "headline",
          stepId: "lic_2a",
          label: "have both license + explicit mandatory degree requirement",
          parentStepId: "lic_2",
        },
        {
          type: "headline",
          stepId: "lic_2a_i",
          label: "backed by occupational licensing law requiring a degree",
          parentStepId: "lic_2a",
        },
        {
          type: "headline",
          stepId: "lic_2a_ii",
          label: "have license evidence establishing a non-degree prerequisite",
          parentStepId: "lic_2a",
        },
        {
          type: "headline",
          stepId: "lic_2a_ii_a",
          label: "of those {n:lic_2a_ii} list an associate's or bachelor's as the highest mandatory degree",
          parentStepId: "lic_2a_ii",
        },
        {
          type: "headline",
          stepId: "lic_2a_unresolved",
          label: "have missing, inconclusive or conflicting license evidence",
          parentStepId: "lic_2a",
        },
      ],
    },
    {
      title: "Total Degree-Required Jobs",
      subtitle:
        "This count combines explicit degree requirements ({n:deg_2}) with hidden license barriers ({n:lic_2b_i}).",
      rows: [
        {
          type: "headline",
          stepId: "lic_3",
          label:
            "total jobs effectively requiring a higher education degree[[ — {pct:lic_3/total} of all accessible descriptions]]",
          parentStepId: "lic_1",
        },
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// LEGAL RESEARCH layout
// ---------------------------------------------------------------------------

const LEGAL_LAYOUT: AreaLayout = {
  sections: [
    {
      title: "The Gap",
      subtitle:
        "Recorded legal findings for jobs requiring an associate's or bachelor's degree. Missing results can reflect skipped, failed or incomplete research.",
      rows: [
        {
          type: "headline",
          stepId: "legal_jd",
          label: "job descriptions require a college degree (assoc/bach)",
        },
        {
          type: "headline",
          stepId: "legal_jd_hasrows",
          label: "have at least one legal research row (Policy Synth produced findings)",
          parentStepId: "legal_jd",
        },
        {
          type: "headline",
          stepId: "legal_jd_nostat",
          label: "have no recorded legal findings[[ ({pct:legal_jd_nostat/legal_jd})]]",
          parentStepId: "legal_jd",
        },
      ],
    },
    {
      title: "License Crosswalk",
      subtitle:
        "Cross-referencing occupational licensing research with general legal research for jobs with both requirements",
      rows: [
        { type: "headline", stepId: "legal_cross_lic_jd_deg", label: "have both license + explicit degree" },
        {
          type: "headline",
          stepId: "legal_cross_jd_not_lic_deg_prereq",
          label: "have a confirmed non-degree licensing prerequisite",
          parentStepId: "legal_cross_lic_jd_deg",
        },
        {
          type: "headline",
          stepId: "legal_cross_jd_not_lic_other_legal",
          label: "of those, found to have some other legal mandate requiring a degree",
          parentStepId: "legal_cross_jd_not_lic_deg_prereq",
        },
      ],
    },
    {
      title: "Exact Matches",
      subtitle:
        "Job titles that match exactly with a job title or occupation in a statute or regulation that explicitly mandates a degree — strongest legal evidence",
      rows: [
        {
          type: "headline",
          stepId: "legal_ex",
          label: "exact title matches in a statute or regulation mandating a degree",
          parentStepId: "legal_u",
        },
        {
          type: "headline",
          stepId: "legal_ex_ug",
          label: "require associate's / bachelor's",
          parentStepId: "legal_ex",
        },
        {
          type: "headline",
          stepId: "legal_ex_grad",
          label: "exclusively graduate / professional",
          parentStepId: "legal_ex",
        },
        {
          type: "group",
          headerStepId: "legal_ex_ug_lic",
          headerLabel: "with occupational license",
          parentStepId: "legal_ex_ug",
          children: [
            {
              type: "headline",
              stepId: "legal_ex_ug_lic_deg_prereq",
              label: "licensing law requires a college degree pre-requisite",
              parentStepId: "legal_ex_ug_lic",
            },
            {
              type: "headline",
              stepId: "legal_ex_ug_lic_no_deg_prereq",
              label: "license coded 'high school' but legal research found implicit associate's degree",
              parentStepId: "legal_ex_ug_lic",
            },
          ],
        },
        {
          type: "headline",
          stepId: "legal_ex_ug_nolic",
          label: "no license — degree mandate from other law",
          parentStepId: "legal_ex_ug",
        },
      ],
    },
    {
      title: "Partial Matches",
      subtitle:
        "Job titles that partially match a statute or regulation — further research required to confirm.[[ Of {n?:legal_pa} partial matches, {n:legal_pa_ug} involve associate's/bachelor's degrees, {n:legal_pa_grad} graduate.]]",
      rows: [
        {
          type: "headline",
          stepId: "legal_pa",
          label: "partial title matches in statute/regulation mandating a degree",
          parentStepId: "legal_u",
        },
        {
          type: "headline",
          stepId: "legal_pa_ug",
          label: "associate's / bachelor's (explicit or implicit in law)",
          parentStepId: "legal_pa",
        },
        {
          type: "headline",
          stepId: "legal_pa_grad",
          label: "graduate / professional (exclusive — not also in UG)",
          parentStepId: "legal_pa",
        },
        {
          type: "group",
          headerStepId: "legal_pa_ug_lic",
          headerLabel: "with occupational license",
          parentStepId: "legal_pa_ug",
          children: [
            {
              type: "headline",
              stepId: "legal_pa_ug_lic_bg_bach",
              label: "licensing law requires a bachelor's degree",
              parentStepId: "legal_pa_ug_lic",
            },
            {
              type: "headline",
              stepId: "legal_pa_ug_lic_bg_hs_sc",
              label:
                "licensing law requires some college or high school (disagreement with legal UG finding)",
              parentStepId: "legal_pa_ug_lic",
            },
            {
              type: "headline",
              stepId: "legal_pa_ug_lic_bg_grad",
              label: "licensing law requires a graduate degree",
              parentStepId: "legal_pa_ug_lic",
            },
            {
              type: "headline",
              stepId: "legal_pa_ug_lic_bg_other",
              label: "have other, missing or conflicting license evidence",
              parentStepId: "legal_pa_ug_lic",
            },
          ],
        },
        {
          type: "headline",
          stepId: "legal_pa_ug_nolic",
          label: "no license — other law imposes degree",
          parentStepId: "legal_pa_ug",
        },
      ],
    },
    {
      title: "Bottom Line",
      subtitle:
        "The legal count includes exact and partial title matches. Separately, {n:legal_jd} job descriptions require an undergraduate degree. The two groups can overlap.",
      rows: [
        {
          type: "headline",
          stepId: "legal_sum_nolic",
          label: "jobs with a reviewed undergraduate mandate and no occupational license",
        },
        {
          type: "headline",
          stepId: "legal_gap_jd_not_explicit",
          label: "jobs with a legal degree mandate whose descriptions allow a non-degree path",
        },
      ],
    },
    {
      title: "Total Legally Mandated",
      subtitle:
        "Each job counts once if its license or a reviewed statute or regulation requires an undergraduate degree. A separate legal mandate counts even when the license has a lower prerequisite.",
      rows: [
        {
          type: "headline",
          stepId: "legal_lic_ug_total",
          label: "jobs subject to occupational licensing laws with assoc/bach degree pre-requisites",
        },
        {
          type: "headline",
          stepId: "legal_reclassified",
          label: "jobs where review lowered the license prerequisite from an undergraduate degree",
        },
        {
          type: "headline",
          stepId: "legal_total_mandated",
          label: "distinct jobs with an undergraduate mandate in license or legal findings",
        },
        {
          type: "headline",
          stepId: "legal_gap_329_minus_229",
          label: "jobs with a mandate but no recorded undergraduate requirement in the description",
          parentStepId: "legal_total_mandated",
        },
        {
          type: "headline",
          stepId: "legal_lic_ug_no_jd_deg",
          label: "license jobs with assoc/bach pre-requisite but JD doesn't include degree",
        },
      ],
    },
  ],
};

const AREA_LAYOUTS: Record<string, AreaLayout> = {
  job_description_analysis: DEGREE_LAYOUT,
  occupational_license_analysis: LICENSE_LAYOUT,
  legal_research_analysis: LEGAL_LAYOUT,
};

// ---------------------------------------------------------------------------
// Flatten layout rows → accordion entries
// ---------------------------------------------------------------------------

interface Entry {
  stepId: string;
  label: string;
  parentId?: string;
  requires?: keyof StateGlossary;
}

function flattenRow(row: SectionRow): Entry[] {
  switch (row.type) {
    case "headline":
      return [{ stepId: row.stepId, label: row.label, parentId: row.parentStepId, requires: row.requires }];
    case "bar":
      return row.segments.map((seg) => ({
        stepId: seg.stepId,
        label: seg.label,
        parentId: row.parentStepId,
      }));
    case "split":
      return [
        { stepId: row.left.stepId, label: row.left.label, parentId: row.parentStepId },
        { stepId: row.right.stepId, label: row.right.label, parentId: row.parentStepId },
      ];
    case "group":
      return [
        { stepId: row.headerStepId, label: row.headerLabel, parentId: row.parentStepId },
        ...row.children.flatMap(flattenRow),
      ];
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface SectionSelectPayload {
  filters: Record<string, unknown>;
  columns: string[];
  label: string;
  stepId: string;
  displayFilters: Record<string, unknown>;
  sectionFields: string[];
}

interface Props {
  area: string; // research-area key (drives accent + copy)
  onStepSelect: (payload: SectionSelectPayload) => void;
  onCustomFilters: (filters: Record<string, unknown>) => void;
  activeStepId: string | null;
  isCustom: boolean;
  customFilters: Record<string, unknown> | null;
  selectionNonce: number;
  liveCount: number | null;
  onFunnel?: (items: { n: number; label: string; id: string }[]) => void;
  // Set by the Story→Analyst jump: select this step once the tree has loaded.
  autoSelectId?: string | null;
  autoSelectNonce?: number;
}

// Short rail-funnel label from a row's long label.
function shortFunnelLabel(label: string): string {
  return label.split("—")[0].split("(")[0].trim().replace(/\.$/, "");
}

// Find a step by id anywhere in the API tree.
function findStep(steps: AnalysisStep[], id: string): AnalysisStep | undefined {
  for (const s of steps) {
    if (s.id === id) return s;
    const f = findStep(s.children, id);
    if (f) return f;
  }
  return undefined;
}

export default function SectionAnalysis(options: Props) {
  return html`<sf-analysis .options=${options}></sf-analysis>`;
}

@customElement("sf-analysis")
export class Section extends AnalyzerElement {
  @property({ attribute: false }) options!: Props;
  @state() private tree: AnalysisTree | null = null;
  @state() private error: string | null = null;
  @state() private popField: string | null = null;
  @state() private popAnchor: DOMRect | null = null;
  private readonly counts = new AnalysisCounts(this);
  private lastCounts: Counts | null = null;
  private lastAuto = -1;

  protected override willUpdate(changed: PropertyValues) {
    const { area, activeStepId, selectionNonce } = this.options;
    const previous = changed.get("options") as Props | undefined;
    if (changed.has("options") && area !== previous?.area) {
      this.tree = null;
      this.error = null;
      loadTree(area)
        .then((tree) => {
          if (this.options.area === area) this.tree = tree;
        })
        .catch((error) => {
          if (this.options.area === area) this.error = error.message;
        });
    }
    if (
      changed.has("tree") ||
      (changed.has("options") &&
        (previous?.activeStepId !== activeStepId || previous.selectionNonce !== selectionNonce))
    ) {
      this.popField = null;
      this.popAnchor = null;
    }
  }
  protected override updated(changed: PropertyValues) {
    const { area, onFunnel, autoSelectId, autoSelectNonce, onStepSelect } = this.options;
    const layout = AREA_LAYOUTS[area];
    const { tree } = this;
    const counts = this.counts.value;
    if (tree && layout && onFunnel && counts && (changed.has("tree") || counts !== this.lastCounts)) {
      this.lastCounts = counts;
      const stepCounts: Record<string, number> = {};
      const w = (steps: AnalysisStep[]) => {
        for (const s of steps) {
          stepCounts[s.id] = s.count;
          w(s.children);
        }
      };
      w(tree.root_steps);
      // One headline number per section — the section's first visible row — so
      // every section is represented in the rail funnel.
      const items: { n: number; label: string; id: string }[] = [];
      for (const sec of layout.sections) {
        const e = sec.rows
          .flatMap(flattenRow)
          .find((x) => x.stepId in stepCounts && x.stepId !== "legal_reclassified");
        if (e)
          items.push({
            n: stepCounts[e.stepId],
            label: shortFunnelLabel(fillCopy(e.label, counts) ?? ""),
            id: e.stepId,
          });
      }
      onFunnel(items);
    }
    if (!tree || autoSelectId == null || autoSelectNonce == null) return;
    if (autoSelectNonce === this.lastAuto) return;
    const step = findStep(tree.root_steps, autoSelectId);
    if (!step) return;
    this.lastAuto = autoSelectNonce;
    const df = (step.display_filters ?? step.filters ?? {}) as Record<string, unknown>;
    onStepSelect({
      filters: step.filters,
      columns: step.table_columns,
      label: step.question,
      stepId: step.id,
      displayFilters: df,
      sectionFields: Object.keys(df).filter(isEditableField),
    });
  }
  protected override render() {
    const { area, onStepSelect, onCustomFilters, activeStepId, isCustom, customFilters, liveCount } =
      this.options;
    const { isMobile, tree, error, popField, popAnchor } = this;
    const counts = this.counts.value;
    const loading = !tree && !error;
    const meta = AREA_META[area] ?? AREA_META.job_description_analysis;
    const A = accent(meta.accent);
    const layout = AREA_LAYOUTS[area];

    // Area-wide entry/parent maps (flattened across all sections).
    const { parentOf } = (() => {
      const p: Record<string, string | undefined> = {};
      if (layout)
        for (const sec of layout.sections)
          for (const e of sec.rows.flatMap(flattenRow)) p[e.stepId] = e.parentId;
      return { parentOf: p };
    })();

    if (loading || (tree && !counts))
      return html`<div style=${styles({ padding: 24, color: "var(--fg-3)" })}>Loading…</div>`;
    if (error)
      return html`<div style=${styles({ padding: 24, color: "var(--rust-500)" })}>Error: ${error}</div>`;
    if (!tree || !layout) return null;

    const stepMap = new Map<string, AnalysisStep>();
    const walk = (steps: AnalysisStep[]) => {
      for (const s of steps) {
        stepMap.set(s.id, s);
        walk(s.children);
      }
    };
    walk(tree.root_steps);

    const getStep = (id: string) => stepMap.get(id);
    const getCount = (id: string) => stepMap.get(id)?.count ?? 0;
    const hasStep = (id: string) => stepMap.has(id);
    const reconciliationVisible = area === "legal_research_analysis" && !!tree.has_reconciliation;
    const total = tree.total_non_error;

    const stepVisible = (id: string, requires?: keyof StateGlossary) => {
      if (!hasStep(id)) return false;
      if (requires && !glossary()[requires]) return false;
      if (id === "legal_reclassified" && (!reconciliationVisible || getCount(id) === 0)) return false;
      return true;
    };
    const depthOf = (id: string) => {
      let d = 0;
      let cur = parentOf[id];
      while (cur && hasStep(cur)) {
        d += 1;
        cur = parentOf[cur];
      }
      return d;
    };
    const nodeFields = (step: AnalysisStep | undefined): string[] => {
      const df = (step?.display_filters ?? step?.filters ?? {}) as Record<string, unknown>;
      return Object.keys(df).filter(isEditableField);
    };
    // The parent keeps the effective query while Story unmounts this component.
    const checkedFor = (step: AnalysisStep | undefined, field: string) => {
      const filters = step?.id === activeStepId && customFilters ? customFilters : step?.filters;
      return checkedOptions(filters?.[field], optionsFor(field));
    };

    const openPop = (field: string, btn: HTMLElement) => {
      this.popAnchor = btn.getBoundingClientRect();
      this.popField = field;
    };
    const closePop = () => {
      this.popField = null;
      this.popAnchor = null;
    };

    const handleSelect = (stepId: string) => {
      const step = getStep(stepId);
      if (!step) return;
      onStepSelect({
        filters: step.filters,
        columns: step.table_columns,
        label: step.question,
        stepId: step.id,
        displayFilters: (step.display_filters ?? step.filters) as Record<string, unknown>,
        sectionFields: nodeFields(step),
      });
    };

    const editField = (field: string, checked: Set<string>) => {
      const step = activeStepId ? getStep(activeStepId) : undefined;
      if (!step) return;
      onCustomFilters(
        buildFilters(customFilters ?? step.filters, {
          [field]: { all: optionsFor(field), checked },
        }),
      );
    };
    const toggleOption = (field: string, opt: string) => {
      const cur = checkedFor(getStep(activeStepId ?? ""), field);
      if (cur.has(opt)) cur.delete(opt);
      else cur.add(opt);
      editField(field, cur);
    };
    const setAllOptions = (field: string, all: boolean) => {
      editField(field, new Set(all ? optionsFor(field) : []));
    };

    // ---- Render the filter sentence for one row ----
    const renderSentence = (entry: Entry, active: boolean) => {
      const step = getStep(entry.stepId);
      const fields = nodeFields(step);
      const checkedOf = (f: string) => checkedFor(step, f);
      const liveN = active && isCustom ? liveCount : getCount(entry.stepId);
      const parentId = parentOf[entry.stepId];
      const totalN = parentId && hasStep(parentId) ? getCount(parentId) : total;

      const countSpan = html`<span
        style=${styles({ fontFamily: "var(--font-display)", color: active ? A.deep : "var(--fg-1)", fontWeight: 500, marginRight: 2, fontFeatureSettings: '"lnum" 1, "tnum" 1' })}
      >
        ${liveN?.toLocaleString() ?? "—"}
      </span>`;
      const totalSpan = html`<span style=${styles({ fontWeight: 600, color: "var(--fg-1)" })}
        >${totalN.toLocaleString()}</span
      >`;
      const fieldNode = (f: string, key: string) => {
        const label = fieldClause(f, checkedOf(f));
        return active
          ? EditableChip({ label, color: A.deep, onClick: (e) => openPop(f, e.currentTarget) })
          : StaticChip({ label, color: A.deep });
      };
      const fixedTerms = Object.entries(
        (step?.display_filters ?? step?.filters ?? {}) as Record<string, unknown>,
      )
        .map(([f, v]) => describeFixedFilter(f, v))
        .filter((d): d is string => !!d);
      const fixedNodes = fixedTerms.map(
        (d, i) =>
          html`<span
            ><span style=${styles({ color: "var(--fg-3)" })}> and </span>${LockedChip({ label: d })}</span
          >`,
      );

      const tmpl: NarrToken[] | undefined = active && isCustom ? undefined : STEP_TEMPLATE[entry.stepId];
      let body: unknown;
      if (tmpl) {
        body = html`
          ${tmpl.map((tok, i) => {
            if (typeof tok === "string")
              return html`<span style=${styles({ color: "var(--fg-2)" })}>${tok}</span>`;
            if ("count" in tok) return html`<span>${countSpan}</span>`;
            if ("total" in tok) return html`<span>${totalSpan}</span>`;
            return html`<span>${fieldNode(tok.field, `t${i}`)}</span>`;
          })}
          ${fixedNodes}
        `;
      } else if (active && fields.length === 0 && fixedTerms.length) {
        body = html`${countSpan} job descriptions ${fixedTerms.join(" and ")}`;
      } else if (fields.length === 0) {
        body = html`<span style=${styles({ color: "var(--fg-3)", fontStyle: "italic" })}
          >${countSpan} — computed from other steps; no directly editable filters.</span
        >`;
      } else {
        body = html`
          ${countSpan}
          <span style=${styles({ color: "var(--fg-3)" })}> jobs that </span>
          ${fields.map(
            (f, idx) =>
              html`<span
                >${idx > 0 ? html`<span style=${styles({ color: "var(--fg-3)" })}> and </span>` : null}${fieldNode(f, f)}</span
              >`,
          )}
          ${fixedNodes}
        `;
      }

      return html`<span
        style=${styles({ fontFamily: "var(--font-serif)", fontSize: active ? 16 : 15, lineHeight: active ? 1.65 : 1.6, color: "var(--fg-1)", textWrap: "pretty" as const })}
      >
        ${body}
      </span>`;
    };

    // ---- One accordion row (left numeral + right sentence) ----
    const renderRow = (entry: Entry, anyActive: boolean) => {
      const step = getStep(entry.stepId);
      if (!step) return null;
      const active = activeStepId === entry.stepId;
      const edited = active && isCustom;
      const dim = anyActive && !active;
      const depth = depthOf(entry.stepId);
      const parentId = parentOf[entry.stepId];
      const parentN = parentId && hasStep(parentId) ? getCount(parentId) : total;
      const liveN = active && isCustom ? liveCount : getCount(entry.stepId);
      const pct = !edited && liveN != null && parentN > 0 ? Math.round((liveN / parentN) * 1000) / 10 : null;
      const numSize = depth === 0 ? "lg" : depth === 1 ? "md" : "sm";
      const report = edited ? undefined : reportNarrative(glossary().code, entry.stepId);
      const note = !edited && !report ? STEP_NOTE[entry.stepId] : undefined;

      return html`<div
        data-row-id=${entry.stepId}
        style=${styles({
          display: "grid",
          gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 5fr) minmax(0, 7fr)",
          gap: isMobile ? 10 : 22,
          alignItems: "stretch",
          padding: isMobile ? "12px 0" : "14px 0",
          borderBottom: "1px solid var(--border-hair)",
          opacity: dim ? 0.45 : 1,
          transition: "opacity var(--dur-base) var(--ease-standard)",
        })}
      >
        <button
          @click=${() => handleSelect(entry.stepId)}
          style=${styles({
            textAlign: "left",
            background: "transparent",
            border: 0,
            padding: 0,
            paddingLeft: depth * (isMobile ? 14 : 24),
            cursor: "pointer",
            minWidth: 0,
          })}
        >
          <div style=${styles({ display: "flex", flexDirection: "column", gap: 6 })}>
            <div style=${styles({ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" })}>
              ${liveN == null ? "—" : BigNumeral({ n: liveN, size: numSize as "lg" | "md" | "sm", color: active ? A.deep : "var(--fg-1)", italic: active && isCustom })}
              ${
                pct != null && parentId && hasStep(parentId)
                  ? html`<span
                      style=${styles({ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--fg-3)", fontFeatureSettings: '"lnum" 1, "tnum" 1', whiteSpace: "nowrap" })}
                    >
                      ${pct.toFixed(pct < 10 ? 1 : 0)}% of ${parentN.toLocaleString()}
                    </span>`
                  : null
              }
              ${
                active && isCustom
                  ? html`<span
                      style=${styles({ fontFamily: "var(--font-sans)", fontSize: 10, fontWeight: 600, color: A.deep, background: A.surface, padding: "2px 6px", borderRadius: "var(--radius-sm)", textTransform: "uppercase", letterSpacing: "0.08em" })}
                      >edited</span
                    >`
                  : null
              }
            </div>
            ${!edited ? html`<div style=${styles({ fontFamily: "var(--font-serif)", fontSize: 14, lineHeight: 1.5, color: "var(--fg-2)", maxWidth: "38ch", textWrap: "pretty" as const })}>${fillCopy(entry.label, counts) ?? ""}</div>` : null}
            <div style=${styles({ marginTop: 4, maxWidth: 280 })}>
              ${!edited && liveN != null ? RatioBar({ n: liveN, of: parentN, color: A.primary, faded: dim }) : null}
            </div>
            ${
              step.report_count != null && !(active && isCustom)
                ? html`<div
                    style=${styles({
                      marginTop: 6,
                      display: "inline-block",
                      background: "var(--amber-100)",
                      border: "1px solid var(--amber-500)",
                      borderRadius: "var(--radius-sm)",
                      padding: "4px 8px",
                      fontFamily: "var(--font-sans)",
                      fontSize: 11,
                      lineHeight: 1.4,
                      color: "var(--ink-1)",
                    })}
                  >
                    <span
                      style=${styles({ fontFamily: "var(--font-mono)", fontWeight: 700, color: "#7A5A18", fontFeatureSettings: '"lnum" 1, "tnum" 1' })}
                    >
                      Historical comparison · ${step.report_count.toLocaleString()} jobs
                    </span>
                    ${step.report_label ? html`<span style=${styles({ color: "var(--fg-3)", fontStyle: "italic", marginLeft: 6 })}>(${step.report_label})</span>` : null}
                  </div>`
                : null
            }
          </div>
        </button>

        ${
          active
            ? html`<div
                style=${styles({
                  position: "relative",
                  padding: isMobile ? "12px 12px" : "14px 16px 14px 20px",
                  margin: isMobile ? 0 : "-6px 0 -6px -22px",
                  background: A.surface,
                  border: `1px solid ${A.soft}`,
                  borderLeft: `3px solid ${A.primary}`,
                  borderRadius: isMobile ? "var(--radius-md)" : "0 var(--radius-md) var(--radius-md) 0",
                  boxShadow: "var(--shadow-sm)",
                  minWidth: 0,
                })}
              >
                ${Eyebrow({ color: A.deep, dot: A.primary, children: html`Editing this filter` })}
                <div style=${styles({ marginTop: 6, marginBottom: report || note ? 12 : 0 })}>
                  ${renderSentence(entry, true)}
                </div>
                ${
                  report || note
                    ? html`<div
                        style=${styles({ borderTop: `1px dashed ${A.soft}`, paddingTop: 10, fontFamily: "var(--font-serif)", fontSize: 13, lineHeight: 1.55, color: "var(--fg-2)", fontStyle: "italic" })}
                      >
                        <span
                          style=${styles({ fontFamily: "var(--font-sans)", fontStyle: "normal", fontSize: 10, fontWeight: 600, textTransform: "uppercase", letterSpacing: "var(--tracking-eyebrow)", color: A.deep, marginRight: 6 })}
                        >
                          ${report ? "From the report" : "Note"}
                        </span>
                        ${report || note}
                      </div>`
                    : null
                }
              </div>`
            : html`<button
                @click=${() => handleSelect(entry.stepId)}
                style=${styles({
                  textAlign: "left",
                  background: "transparent",
                  border: 0,
                  padding: isMobile ? "4px 8px" : "6px 12px 6px 14px",
                  margin: isMobile ? 0 : "-6px 0 -6px -14px",
                  cursor: "pointer",
                  borderLeft: "2px solid transparent",
                  borderRadius: isMobile ? "var(--radius-sm)" : "0 var(--radius-sm) var(--radius-sm) 0",
                  minWidth: 0,
                  transition:
                    "background var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard)",
                })}
                @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
                  e.currentTarget.style.background = A.surface;
                  e.currentTarget.style.borderLeftColor = A.soft;
                }}
                @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
                  e.currentTarget.style.background = "transparent";
                  e.currentTarget.style.borderLeftColor = "transparent";
                }}
              >
                ${renderSentence(entry, false)}
              </button>`
        }
      </div>`;
    };

    // ---- One section (donut header + rows) ----
    const renderSection = (section: SectionDef, i: number) => {
      const entries = section.rows.flatMap(flattenRow).filter((e) => stepVisible(e.stepId, e.requires));
      if (entries.length === 0) return null;
      const first = entries[0];
      const firstParent = parentOf[first.stepId];
      const parentForRatio = firstParent && hasStep(firstParent) ? getCount(firstParent) : total;
      const anyActive = !!activeStepId && entries.some((e) => e.stepId === activeStepId);
      // The plain line and subtitle state findings; leave them out when the
      // pipeline stage they rest on didn't run for this dataset.
      const editingSection = anyActive && isCustom;
      const covered = !editingSection && sectionCovered(area, section.title);
      const plain = covered ? fillCopy(SECTION_PLAIN[section.title], counts) : null;
      const subtitle = covered ? fillCopy(section.subtitle, counts) : null;

      return html`<section
        style=${styles({
          borderTop: anyActive ? `1px solid ${A.soft}` : "1px solid var(--border-hair)",
          borderLeft: `3px solid ${anyActive ? A.primary : "transparent"}`,
          background: anyActive ? "linear-gradient(90deg, var(--paper-1), transparent 36%)" : "transparent",
          borderRadius: anyActive ? "0 var(--radius-md) var(--radius-md) 0" : 0,
          paddingTop: isMobile ? 16 : 22,
          paddingLeft: anyActive ? (isMobile ? 10 : 18) : 0,
          marginLeft: anyActive ? (isMobile ? -10 : -18) : 0,
          transition:
            "background var(--dur-base) var(--ease-standard), border-color var(--dur-base) var(--ease-standard), padding var(--dur-base) var(--ease-standard)",
        })}
      >
        <div
          style=${styles({ display: "flex", alignItems: "flex-start", gap: isMobile ? 10 : 18, marginBottom: isMobile ? 12 : 18 })}
        >
          ${!editingSection ? Donut({ n: getCount(first.stepId), of: parentForRatio, color: A.primary, size: isMobile ? 36 : 48, thickness: isMobile ? 5 : 7 }) : null}
          <div style=${styles({ flex: 1, minWidth: 0 })}>
            <div style=${styles({ display: "flex", alignItems: "center", gap: 8 })}>
              ${Eyebrow({ color: A.deep, dot: anyActive ? A.primary : undefined, children: html`${meta.label} · ${section.title}${anyActive ? " · active" : ""}` })}
              ${SECTION_TERMS[section.title] ? GlossaryHint({ term: SECTION_TERMS[section.title], color: A.deep }) : null}
            </div>
            ${
              plain
                ? html`<div
                    style=${styles({ fontFamily: "var(--font-display)", fontSize: isMobile ? 17 : 23, fontWeight: 400, color: "var(--fg-1)", lineHeight: 1.2, letterSpacing: "-0.01em", margin: "6px 0 6px", fontVariationSettings: '"opsz" 36', textWrap: "pretty" as const, maxWidth: "38ch" })}
                  >
                    ${plain}
                  </div>`
                : null
            }
            ${
              subtitle
                ? html`<div
                    style=${styles({ fontFamily: "var(--font-serif)", fontSize: isMobile ? 12.5 : 14, color: "var(--fg-3)", lineHeight: 1.55, maxWidth: "62ch", textWrap: "pretty" as const })}
                  >
                    ${subtitle}
                  </div>`
                : null
            }
          </div>
        </div>
        <div style=${styles({ display: "flex", flexDirection: "column" })}>
          ${entries.map((e) => renderRow(e, anyActive))}
        </div>
      </section>`;
    };

    // ---- Active-row popover ----
    const popNode = (() => {
      if (!popField || !popAnchor || !activeStepId) return null;
      const step = getStep(activeStepId);
      const all = optionsFor(popField);
      const checked = checkedFor(step, popField);
      const m = FIELD_META[popField];
      return Popover({
        open: true,
        anchor: popAnchor,
        onClose: closePop,
        title: m?.label ?? popField,
        subtitle: m?.tooltip,
        extra: GlossaryLink({ field: popField, children: html`What this means &rarr;` }),
        options: all,
        optionLabel: (o) => optionLabel(popField, o),
        checked,
        onToggle: (o) => toggleOption(popField, o),
        onAll: () => setAllOptions(popField, true),
        onNone: () => setAllOptions(popField, false),
      });
    })();

    return html`<div style=${styles({ display: "flex", flexDirection: "column", gap: isMobile ? 18 : 28 })}>
      ${layout.sections.map((s, i) => renderSection(s, i))} ${popNode}
    </div>`;
  }
}
