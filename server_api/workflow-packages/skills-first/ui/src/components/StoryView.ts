import { html, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { AnalyzerElement, styles } from "../elements";
import { AREA_META, SECTION_PLAIN, areaHero, sectionCovered } from "../editorialCopy";
import { accent, Eyebrow } from "./bits";
import { STEP_NOTE } from "../filterRegistry";
import { reportNarrative } from "../reportCopy";
import { fillCopy, glossary, loadTree, AnalysisCounts } from "../stateCopy";
import type { AnalysisStep, AnalysisTree } from "../analysisTree";

// Minimal per-area section→firstStepId map so Story can show a hero numeral.
// Mirrors the SectionAnalysis layout's first row per section.
const SECTION_FIRST: Record<string, { title: string; stepId: string }[]> = {
  job_description_analysis: [
    { title: "Dataset", stepId: "deg_1" },
    { title: "Mandatory Degree Requirements", stepId: "deg_2" },
    { title: "College Degree Jobs", stepId: "deg_2a" },
  ],
  occupational_license_analysis: [
    { title: "Licensed Jobs", stepId: "lic_2" },
    { title: "Hidden Degree Barriers", stepId: "lic_2b_i" },
    { title: "Misleading Language", stepId: "lic_2b_i_c" },
    { title: "License + Explicit Degree (Crosswalk)", stepId: "lic_2a_ii" },
    { title: "Total Degree-Required Jobs", stepId: "lic_3" },
  ],
  legal_research_analysis: [
    { title: "The Gap", stepId: "legal_jd_nostat" },
    { title: "Exact Matches", stepId: "legal_ex" },
    { title: "Partial Matches", stepId: "legal_pa" },
    { title: "Bottom Line", stepId: "legal_sum_nolic" },
  ],
};

function findStep(steps: AnalysisStep[], id: string): AnalysisStep | undefined {
  for (const s of steps) {
    if (s.id === id) return s;
    const f = findStep(s.children, id);
    if (f) return f;
  }
  return undefined;
}

interface Props {
  area: string;
  onJumpToAnalyst: (stepId: string) => void;
  noMandatoryDegreeIdentified?: boolean;
}

export default function StoryView(options: Props) {
  return html`<sf-story .options=${options}></sf-story>`;
}

@customElement("sf-story")
export class Story extends AnalyzerElement {
  @property({ attribute: false }) options!: Props;
  @state() private tree: AnalysisTree | null = null;
  private readonly counts = new AnalysisCounts(this);
  protected override willUpdate(changed: PropertyValues) {
    const { area } = this.options;
    if (changed.has("options") && (changed.get("options") as Props | undefined)?.area !== area) {
      this.tree = null;
      loadTree(area)
        .then((tree) => {
          if (this.options.area === area) this.tree = tree;
        })
        .catch(() => {});
    }
  }
  protected override render() {
    const { area, onJumpToAnalyst, noMandatoryDegreeIdentified } = this.options;
    const { tree } = this;
    const counts = this.counts.value;
    const meta = AREA_META[area] ?? AREA_META.job_description_analysis;
    const hero = areaHero(area, counts, noMandatoryDegreeIdentified);
    const A = accent(meta.accent);

    const chapters = SECTION_FIRST[area] ?? [];

    return html`<article style=${styles({ maxWidth: 760, margin: "0 auto" })}>
      ${Eyebrow({ color: A.deep, children: html`${meta.label} analysis` })}
      <h1
        style=${styles({
          fontFamily: "var(--font-display)",
          fontWeight: 500,
          fontSize: "clamp(2.2rem, 4vw, 3.2rem)",
          lineHeight: 1.04,
          letterSpacing: "-0.022em",
          color: "var(--fg-1)",
          margin: "10px 0 14px",
          fontVariationSettings: '"opsz" 60',
          textWrap: "balance" as const,
        })}
      >
        ${hero?.headline ?? "\u00a0"}
      </h1>
      <p
        style=${styles({ fontFamily: "var(--font-serif)", fontSize: 19, lineHeight: 1.6, color: "var(--fg-2)", margin: "0 0 40px", maxWidth: "64ch" })}
      >
        ${hero?.subhead}
      </p>

      ${chapters.map((ch, i) => {
        const step = tree ? findStep(tree.root_steps, ch.stepId) : undefined;
        const n = step?.count ?? null;
        const plain =
          (sectionCovered(area, ch.title) && fillCopy(SECTION_PLAIN[ch.title], counts)) || ch.title;
        const report = reportNarrative(glossary().code, ch.stepId) ?? STEP_NOTE[ch.stepId];
        return html`<section
          style=${styles({ borderTop: "1px solid var(--border-hair)", padding: "32px 0 8px" })}
        >
          ${Eyebrow({ color: A.deep, children: html`Finding ${String(i + 1).padStart(2, "0")}` })}
          <h2
            style=${styles({
              fontFamily: "var(--font-display)",
              fontWeight: 500,
              fontSize: 30,
              lineHeight: 1.12,
              letterSpacing: "-0.018em",
              color: "var(--fg-1)",
              margin: "8px 0 18px",
              fontVariationSettings: '"opsz" 40',
              textWrap: "pretty" as const,
              maxWidth: "30ch",
            })}
          >
            ${plain}
          </h2>

          <div style=${styles({ borderLeft: `3px solid ${A.primary}`, paddingLeft: 22, margin: "0 0 18px" })}>
            <div
              class="num-lg"
              style=${styles({
                fontFamily: "var(--font-display)",
                fontWeight: 400,
                fontSize: "clamp(56px, 9vw, 88px)",
                lineHeight: 0.95,
                letterSpacing: "-0.03em",
                color: A.deep,
                fontFeatureSettings: '"lnum" 1, "tnum" 1',
              })}
            >
              ${n != null ? n.toLocaleString() : "—"}
            </div>
          </div>

          ${
            report
              ? html`<blockquote
                  style=${styles({
                    fontFamily: "var(--font-serif)",
                    fontStyle: "italic",
                    fontSize: 16,
                    lineHeight: 1.6,
                    color: "var(--fg-2)",
                    margin: "0 0 16px",
                    paddingLeft: 0,
                    maxWidth: "60ch",
                  })}
                >
                  <span
                    style=${styles({
                      fontFamily: "var(--font-sans)",
                      fontStyle: "normal",
                      fontSize: 10,
                      fontWeight: 600,
                      textTransform: "uppercase",
                      letterSpacing: "var(--tracking-eyebrow)",
                      color: A.deep,
                      marginRight: 8,
                    })}
                    >From the report</span
                  >
                  ${report}
                </blockquote>`
              : null
          }

          <button
            @click=${() => onJumpToAnalyst(ch.stepId)}
            style=${styles({
              fontFamily: "var(--font-sans)",
              fontSize: 13,
              fontWeight: 600,
              color: A.deep,
              background: "transparent",
              border: 0,
              padding: 0,
              cursor: "pointer",
              textDecoration: "underline",
              textUnderlineOffset: 3,
            })}
          >
            Filter this in the analyst view →
          </button>
        </section>`;
      })}
    </article>`;
  }
}
