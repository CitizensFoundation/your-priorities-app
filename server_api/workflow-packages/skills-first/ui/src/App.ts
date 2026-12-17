import { html, type PropertyValues } from "lit";
import { customElement, state } from "lit/decorators.js";
import { AnalyzerElement, styles } from "./elements";
import DataTable from "./components/DataTable";
import SectionAnalysis, { type SectionSelectPayload } from "./components/SectionAnalysis";
import StoryView from "./components/StoryView";
import Glossary, { GlossaryDrawer } from "./components/Glossary";

import { accent, Eyebrow, Spine } from "./components/bits";
import { AREA_META, areaHero } from "./editorialCopy";
import { neutralGlossary, setStateContext, AnalysisCounts } from "./stateCopy";
import { fetchWithRetry, getStatus, RESEARCH_AREAS, type ResearchAreaKey } from "./api";
import { getStateName } from "./stateOptions";
import burnesMark from "./assets/burnes-mark.svg";

type TabKey = ResearchAreaKey | "all" | "glossary";
type ViewMode = "story" | "analyst";
type LoadState = "loading" | "ready" | "error";
type FunnelItem = { n: number; label: string; id: string };

const RAIL_HINT: Record<string, string> = {
  job_description_analysis: "Who needs a degree — and who decides.",
  occupational_license_analysis: "Hidden degree barriers inside licensing law.",
  legal_research_analysis: "What the law actually requires.",
};
const RAIL_TAB: Record<string, string> = {
  job_description_analysis: "Degree Requirements",
  occupational_license_analysis: "Occupational Licenses",
  legal_research_analysis: "Legal Research",
};

interface Selection {
  stepId: string;
  label: string;
  columns: string[];
  displayFilters: Record<string, unknown>;
  sectionFields: string[];
  filters: Record<string, unknown>;
}

function ViewToggle({ view, onChange }: { view: ViewMode; onChange: (v: ViewMode) => void }) {
  const opts: { id: ViewMode; label: string }[] = [
    { id: "story", label: "Story" },
    { id: "analyst", label: "Analyst" },
  ];
  return html`<div
    style=${styles({ display: "inline-flex", background: "var(--paper-2)", borderRadius: "var(--radius-md)", padding: 3, border: "1px solid var(--border-soft)" })}
  >
    ${opts.map((o) => {
      const on = view === o.id;
      return html`<button
        @click=${() => onChange(o.id)}
        style=${styles({
          fontFamily: "var(--font-sans)",
          fontSize: 12.5,
          fontWeight: on ? 600 : 500,
          padding: "6px 14px",
          background: on ? "var(--paper-0)" : "transparent",
          color: on ? "var(--fg-1)" : "var(--fg-3)",
          border: 0,
          borderRadius: "var(--radius-sm)",
          cursor: "pointer",
          boxShadow: on ? "var(--shadow-xs)" : "none",
          transition: "all var(--dur-fast) var(--ease-standard)",
        })}
      >
        ${o.label}
      </button>`;
    })}
  </div>`;
}

function LeftRail({
  activeTab,
  onTab,
  funnel,
  funnelAccent,
  onFunnelClick,
  activeStepId,
  mobile,
  onClose,
}: {
  activeTab: TabKey;
  onTab: (t: TabKey) => void;
  funnel: FunnelItem[];
  funnelAccent: string;
  onFunnelClick: (id: string) => void;
  activeStepId: string | null;
  mobile?: boolean;
  onClose?: () => void;
}) {
  const handleTab = (t: TabKey) => {
    onTab(t);
    if (mobile) onClose?.();
  };
  const handleFunnel = (id: string) => {
    onFunnelClick(id);
    if (mobile) onClose?.();
  };
  return html`<aside
    class="ed-scroll"
    style=${styles({
      width: mobile ? "min(280px, 85vw)" : 248,
      flexShrink: 0,
      background: "var(--paper-1)",
      borderRight: "1px solid var(--border-hair)",
      display: "flex",
      flexDirection: "column",
      padding: "22px 0",
      overflowY: "auto",
      ...(mobile
        ? {
            position: "fixed",
            top: 0,
            left: 0,
            bottom: 0,
            zIndex: 50,
            boxShadow: "var(--shadow-lg, 0 10px 32px rgba(0,0,0,0.18))",
          }
        : {}),
    })}
  >
    ${
      mobile
        ? html`<div style=${styles({ padding: "0 20px 12px", display: "flex", justifyContent: "flex-end" })}>
            <button
              @click=${onClose}
              aria-label="Close menu"
              style=${styles({
                background: "transparent",
                border: "1px solid var(--border-hard)",
                borderRadius: "var(--radius-md)",
                padding: "4px 10px",
                fontFamily: "var(--font-sans)",
                fontSize: 12,
                cursor: "pointer",
                color: "var(--fg-2)",
              })}
            >
              Close ×
            </button>
          </div>`
        : null
    }
    <div style=${styles({ padding: "0 20px 10px" })}>${Eyebrow({ children: html`Analyses` })}</div>
    <nav style=${styles({ padding: "0 8px" })}>
      ${RESEARCH_AREAS.map((ra) => {
        const on = activeTab === ra.key;
        const A = accent(AREA_META[ra.key]?.accent ?? "terracotta");
        return html`<button
          @click=${() => handleTab(ra.key)}
          style=${styles({
            display: "block",
            width: "100%",
            textAlign: "left",
            border: 0,
            padding: "10px 12px",
            margin: "1px 0",
            cursor: "pointer",
            background: on ? "var(--paper-0)" : "transparent",
            borderRadius: "var(--radius-md)",
            borderLeft: `2px solid ${on ? A.primary : "transparent"}`,
            boxShadow: on ? "var(--shadow-xs)" : "none",
            transition: "all var(--dur-fast) var(--ease-standard)",
          })}
          @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
            if (!on) e.currentTarget.style.background = "var(--paper-2)";
          }}
          @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
            if (!on) e.currentTarget.style.background = "transparent";
          }}
        >
          <div style=${styles({ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 3 })}>
            <span
              style=${styles({ width: 8, height: 8, borderRadius: 999, background: A.primary, display: "inline-block", flexShrink: 0, transform: "translateY(-1px)" })}
            ></span>
            <span
              style=${styles({ fontFamily: "var(--font-sans)", fontSize: 14, fontWeight: on ? 600 : 500, color: on ? "var(--fg-1)" : "var(--fg-2)", lineHeight: 1.3 })}
              >${RAIL_TAB[ra.key]}</span
            >
          </div>
          <div
            style=${styles({ fontFamily: "var(--font-serif)", fontSize: 12, fontStyle: "italic", color: "var(--fg-4)", paddingLeft: 16, lineHeight: 1.4 })}
          >
            ${RAIL_HINT[ra.key]}
          </div>
        </button>`;
      })}
      <button
        @click=${() => handleTab("all")}
        style=${styles({
          display: "block",
          width: "100%",
          textAlign: "left",
          border: 0,
          padding: "10px 12px",
          margin: "1px 0",
          cursor: "pointer",
          background: activeTab === "all" ? "var(--paper-0)" : "transparent",
          borderRadius: "var(--radius-md)",
          borderLeft: `2px solid ${activeTab === "all" ? "var(--ink-2)" : "transparent"}`,
        })}
        @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
          if (activeTab !== "all") e.currentTarget.style.background = "var(--paper-2)";
        }}
        @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
          if (activeTab !== "all") e.currentTarget.style.background = "transparent";
        }}
      >
        <span
          style=${styles({ fontFamily: "var(--font-sans)", fontSize: 14, fontWeight: activeTab === "all" ? 600 : 500, color: "var(--fg-2)" })}
          >All data</span
        >
      </button>
      <button
        @click=${() => handleTab("glossary")}
        style=${styles({
          display: "block",
          width: "100%",
          textAlign: "left",
          border: 0,
          padding: "10px 12px",
          margin: "1px 0",
          cursor: "pointer",
          background: activeTab === "glossary" ? "var(--paper-0)" : "transparent",
          borderRadius: "var(--radius-md)",
          borderLeft: `2px solid ${activeTab === "glossary" ? "var(--ink-2)" : "transparent"}`,
        })}
        @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
          if (activeTab !== "glossary") e.currentTarget.style.background = "var(--paper-2)";
        }}
        @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
          if (activeTab !== "glossary") e.currentTarget.style.background = "transparent";
        }}
      >
        <span
          style=${styles({ fontFamily: "var(--font-sans)", fontSize: 14, fontWeight: activeTab === "glossary" ? 600 : 500, color: "var(--fg-2)" })}
          >Glossary</span
        >
      </button>
    </nav>

    ${
      activeTab !== "all" && activeTab !== "glossary" && funnel.length > 0
        ? html`<div
            style=${styles({ padding: "22px 20px 10px", marginTop: 10, borderTop: "1px solid var(--border-hair)" })}
          >
            ${Eyebrow({ children: html`The funnel` })}
            <div style=${styles({ marginTop: 12 })}>
              ${Spine({ items: funnel, color: funnelAccent, onItem: (i) => handleFunnel(funnel[i].id), activeIndex: funnel.findIndex((f) => f.id === activeStepId) })}
            </div>
          </div>`
        : null
    }

    <div style=${styles({ flex: 1, minHeight: 16 })}></div>
    <div
      style=${styles({ padding: "16px 20px 0", borderTop: "1px solid var(--border-hair)", fontFamily: "var(--font-serif)", fontSize: 12, lineHeight: 1.45, color: "var(--fg-3)", fontStyle: "italic" })}
    >
      An analysis tool for the Burnes Center for Social Change, Northeastern University.
    </div>
  </aside>`;
}

@customElement("yp-skills-first")
export class SkillsFirst extends AnalyzerElement {
  @state() private railOpen = false;
  @state() private dataStatus: Awaited<ReturnType<typeof getStatus>> | null = null;
  @state() private loadState: LoadState = "loading";
  @state() private loadError: string | null = null;
  @state() private workforceLabel = "";
  @state() private view: ViewMode = "analyst";
  @state() private activeTab: TabKey = "job_description_analysis";
  @state() private funnel: FunnelItem[] = [];
  @state() private selection: Selection | null = null;
  @state() private selectionNonce = 0;
  @state() private tableFilters: Record<string, unknown> | null = null;
  @state() private tableColumns: string[] | null = null;
  @state() private tableFilterDisplay: unknown | null = null;
  @state() private filterLabel: string | null = null;
  @state() private activeStepId: string | null = null;
  @state() private isCustom = false;
  @state() private liveCount: number | null = null;
  @state() private analysisOpen = false;
  @state() private glossaryPanel: { open: boolean; target?: string; nonce: number } = {
    open: false,
    nonce: 0,
  };
  @state() private jump: { id: string; nonce: number } | null = null;
  @state() private tableHeight = Math.round(window.innerHeight * (this.isMobile ? 0.55 : 0.4));
  private readonly counts = new AnalysisCounts(this);
  private dragging = false;
  private readonly onDragStart = (event: MouseEvent | TouchEvent) => {
    event.preventDefault();
    this.dragging = true;
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
  };
  private readonly openGlossary = (event: Event) => {
    this.glossaryPanel = {
      open: true,
      target: (event as CustomEvent<string>).detail,
      nonce: this.glossaryPanel.nonce + 1,
    };
  };
  private readonly closeGlossary = () => {
    this.glossaryPanel = { ...this.glossaryPanel, open: false };
  };
  private readonly escape = (event: KeyboardEvent) => {
    if (this.glossaryPanel.open && event.key === "Escape") this.closeGlossary();
  };
  private stopDragging?: () => void;
  private stopPolling?: () => void;
  override connectedCallback() {
    super.connectedCallback();
    this.addEventListener("sf-glossary", this.openGlossary);
    document.addEventListener("keydown", this.escape);
    this.stopDragging = this.listenForResize();
    this.stopPolling = this.watchStage();
  }
  override disconnectedCallback() {
    this.stopDragging?.();
    this.stopPolling?.();
    document.removeEventListener("keydown", this.escape);
    this.removeEventListener("sf-glossary", this.openGlossary);
    super.disconnectedCallback();
  }
  private listenForResize() {
    const applyMove = (clientY: number) => {
      const main = this.querySelector("main");
      if (!this.dragging || !main) return;
      const rect = main.getBoundingClientRect();
      const next = Math.max(160, Math.min(rect.bottom - clientY, rect.height - 120));
      this.tableHeight = next;
    };
    const onMove = (e: MouseEvent) => applyMove(e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (!this.dragging) return;
      const t = e.touches[0];
      if (t) {
        applyMove(t.clientY);
        e.preventDefault();
      }
    };
    const onUp = () => {
      this.dragging = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onUp);
    window.addEventListener("touchcancel", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onUp);
      window.removeEventListener("touchcancel", onUp);
    };
  }
  private watchStage() {
    if (window.parent !== window) return;
    const controller = new AbortController();
    const check = () => {
      if (!document.hidden)
        void fetchWithRetry("./revision", { signal: controller.signal }, 1).catch(() => {});
    };
    const timer = window.setInterval(check, 15000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", check);
    };
  }
  protected override firstUpdated() {
    getStatus()
      .then((s) => {
        if (s.status === "ok") {
          this.dataStatus = s;
          const code = (s.dataset_state || "WORKFLOW").toUpperCase();
          const name = getStateName(code, s.dataset_state_name || code);
          const g = s.glossary ?? neutralGlossary(code, name);
          setStateContext(g, s.coverage ?? null);
          this.workforceLabel = `${g.name} ${g.workforce}`;
          this.loadState = "ready";
        } else {
          this.loadError = (s as unknown as { error?: string }).error ?? "Database not loaded";
          this.loadState = "error";
        }
      })
      .catch((e: unknown) => {
        this.loadError = e instanceof Error ? e.message : "Cannot connect to API server";
        this.loadState = "error";
      });
  }
  protected override updated(changed: PropertyValues) {
    if (changed.has("tableFilters") && this.tableFilters && !changed.get("tableFilters")) {
      this.querySelector<HTMLButtonElement>('[aria-controls="analysis-details"]')?.focus({
        preventScroll: true,
      });
    }
    if (changed.has("glossaryPanel") && this.glossaryPanel.open)
      this.querySelector<HTMLButtonElement>('[aria-label="Close the glossary"]')?.focus({
        preventScroll: true,
      });
    const { analysisOpen, activeStepId } = this;
    if (!changed.has("analysisOpen") && !changed.has("activeStepId")) return;
    const pane = this.querySelector<HTMLElement>("#analysis-details");
    if (!analysisOpen || !pane || !activeStepId) return;
    const row = pane.querySelector(`[data-row-id="${CSS.escape(activeStepId)}"]`);
    if (!row) return;
    const offset = row.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    if (offset < 0 || offset >= pane.clientHeight) pane.scrollTop += offset;
  }
  protected override render() {
    const { isMobile, onDragStart, closeGlossary, tableHeight } = this;
    const embedded = window.self !== window.top;
    const counts = this.counts.value;
    const {
      railOpen,
      dataStatus,
      loadState,
      loadError,
      workforceLabel,
      view,
      activeTab,
      funnel,
      selection,
      selectionNonce,
      tableFilters,
      tableColumns,
      tableFilterDisplay,
      filterLabel,
      activeStepId,
      isCustom,
      liveCount,
      analysisOpen,
      glossaryPanel,
      jump,
    } = this;
    const handleStepSelect = (p: SectionSelectPayload) => {
      // A Story jump is consumed by selection, even if the analyst later remounts.
      this.jump = null;
      this.selection = {
        stepId: p.stepId,
        label: p.label,
        columns: p.columns,
        displayFilters: p.displayFilters,
        sectionFields: p.sectionFields,
        filters: p.filters,
      };
      this.tableFilters = p.filters;
      this.tableColumns = p.columns;
      this.tableFilterDisplay = p.displayFilters;
      this.filterLabel = p.label;
      this.activeStepId = p.stepId;
      this.isCustom = false;
      this.selectionNonce = this.selectionNonce + 1;
    };
    const handleCustomFilters = (filters: Record<string, unknown>) => {
      this.tableFilters = filters;
      this.tableFilterDisplay = filters;
      this.isCustom = true;
      if (selection) this.tableColumns = selection.columns;
    };
    const clearAll = () => {
      this.analysisOpen = false;
      this.jump = null;
      this.selection = null;
      this.tableFilters = null;
      this.tableColumns = null;
      this.tableFilterDisplay = null;
      this.filterLabel = null;
      this.activeStepId = null;
      this.isCustom = false;
    };
    const onTab = (t: TabKey) => {
      this.activeTab = t;
      clearAll();
      this.funnel = [];
    };
    const onJumpToAnalyst = (stepId: string) => {
      this.view = "analyst";
      this.analysisOpen = false;
      this.activeStepId = stepId;
      this.jump = { id: stepId, nonce: Date.now() }; // tells SectionAnalysis to select it once loaded
    };

    const isAnalysisTab = activeTab !== "all" && activeTab !== "glossary";
    const tableVisible = tableFilters != null;
    const meta = isAnalysisTab ? AREA_META[activeTab] : null;
    const hero =
      isCustom && tableVisible
        ? { headline: "Custom filter", subhead: "The count reflects your current filters." }
        : isAnalysisTab
          ? areaHero(activeTab, counts, dataStatus?.noMandatoryDegreeIdentified)
          : null;
    const A = meta ? accent(meta.accent) : accent("terracotta");
    if (loadState === "loading") {
      return html`<div
        style=${styles({ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100vh", background: "var(--paper-0)" })}
      >
        <img src=${burnesMark} alt="Burnes Center" style=${styles({ height: 44, marginBottom: 14 })} />
        <div
          style=${styles({ fontFamily: "var(--font-display)", fontSize: 22, color: "var(--fg-1)", marginBottom: 4 })}
        >
          Skills-First Analyzer
        </div>
        <div style=${styles({ fontFamily: "var(--font-serif)", fontSize: 14, color: "var(--fg-3)" })}>
          Waking up the server and loading the dataset…
        </div>
      </div>`;
    }
    if (loadState === "error") {
      return html`<div
        style=${styles({ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100vh", background: "var(--paper-0)", padding: 24, textAlign: "center" })}
      >
        <img src=${burnesMark} alt="Burnes Center" style=${styles({ height: 40, marginBottom: 12 })} />
        <div style=${styles({ fontFamily: "var(--font-serif)", color: "var(--rust-500)", marginBottom: 16 })}>
          Couldn't load the dataset: ${loadError ?? "unknown error"}
        </div>
        <button
          @click=${() => {
            this.loadState = "loading";
            this.loadError = null;
            window.location.reload();
          }}
          style=${styles({ fontFamily: "var(--font-sans)", fontSize: 13, padding: "7px 14px", borderRadius: "var(--radius-md)", border: "1px solid var(--border-hard)", background: "transparent", cursor: "pointer" })}
        >
          Retry
        </button>
      </div>`;
    }

    return html`
      <div
        style=${styles({ height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden", background: "var(--paper-0)", color: "var(--fg-2)" })}
      >
        <header
          style=${styles({
            flexShrink: 0,
            background: "var(--paper-0)",
            borderBottom: "1px solid var(--border-hair)",
            padding: embedded ? "6px 16px" : isMobile ? "10px 14px" : "12px 28px",
            display: "flex",
            alignItems: "center",
            gap: isMobile ? 10 : 20,
            minHeight: embedded ? 48 : isMobile ? 56 : 64,
          })}
        >
          ${
            isMobile
              ? html`<button
                  @click=${() => (this.railOpen = true)}
                  aria-label="Open menu"
                  style=${styles({
                    background: "transparent",
                    border: "1px solid var(--border-hard)",
                    borderRadius: "var(--radius-md)",
                    padding: "6px 10px",
                    cursor: "pointer",
                    color: "var(--fg-1)",
                    lineHeight: 1,
                    flexShrink: 0,
                    fontFamily: "var(--font-sans)",
                    fontSize: 16,
                  })}
                >
                  <span aria-hidden="true">☰</span>
                </button>`
              : null
          }
          <div
            style=${styles({ display: "flex", alignItems: "center", gap: isMobile ? 10 : 14, minWidth: 0, flex: isMobile ? 1 : "0 0 auto" })}
          >
            <img
              src=${burnesMark}
              alt="Burnes Center for Social Change"
              style=${styles({ height: isMobile ? 26 : 30, width: "auto", display: "block", flexShrink: 0 })}
            />
            ${!isMobile ? html`<div style=${styles({ height: 28, width: 1, background: "var(--border-hair)" })}></div>` : null}
            <div style=${styles({ display: "flex", flexDirection: "column", lineHeight: 1.1, minWidth: 0 })}>
              <span
                style=${styles({ fontFamily: "var(--font-display)", fontSize: isMobile ? 15 : 19, fontWeight: 500, color: "var(--fg-1)", letterSpacing: "-0.012em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" })}
                >Skills-First Analyzer</span
              >
              ${
                !isMobile
                  ? html`<span
                      style=${styles({ fontFamily: "var(--font-sans)", fontSize: 11, color: "var(--fg-3)", marginTop: 2, textTransform: "uppercase", letterSpacing: "var(--tracking-eyebrow)" })}
                    >
                      Burnes Center · ${workforceLabel}
                    </span>`
                  : null
              }
            </div>
          </div>
          ${!isMobile ? html`<div style=${styles({ flex: 1 })}></div>` : null}
          ${
            dataStatus && !isMobile
              ? html`<div
                  style=${styles({ fontFamily: "var(--font-sans)", fontSize: 12, color: "var(--fg-3)", textAlign: "right", lineHeight: 1.35, whiteSpace: "nowrap" })}
                >
                  <div>
                    <span
                      style=${styles({ fontFamily: "var(--font-mono)", color: "var(--fg-1)", fontWeight: 600, fontFeatureSettings: '"lnum" 1, "tnum" 1' })}
                      >${(dataStatus.unique_titles ?? dataStatus.rows).toLocaleString()}</span
                    >
                    ${(dataStatus.unique_titles ?? dataStatus.rows) === 1 ? "job title" : "job titles"}
                    indexed
                  </div>
                  <div style=${styles({ color: "var(--fg-4)", fontSize: 11 })}>
                    ${dataStatus.rows.toLocaleString()} rows · ${dataStatus.columns} fields
                  </div>
                </div>`
              : null
          }
          ${isAnalysisTab ? ViewToggle({ view, onChange: (v) => (this.view = v) }) : null}
        </header>

        <div style=${styles({ flex: 1, display: "flex", minHeight: 0, position: "relative" })}>
          ${
            isMobile && railOpen
              ? html`<div
                  @click=${() => (this.railOpen = false)}
                  style=${styles({
                    position: "fixed",
                    inset: 0,
                    background: "var(--bg-overlay, rgba(26,24,20,0.5))",
                    zIndex: 49,
                  })}
                ></div>`
              : null
          }
          ${
            !isMobile || railOpen
              ? LeftRail({
                  activeTab,
                  onTab,
                  funnel,
                  funnelAccent: A.primary,
                  onFunnelClick: onJumpToAnalyst,
                  activeStepId,
                  mobile: isMobile,
                  onClose: () => (this.railOpen = false),
                })
              : null
          }

          <main
            style=${styles({ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 })}
          >
            ${
              activeTab === "glossary"
                ? html`<div
                    class="ed-scroll"
                    style=${styles({ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? "16px 14px 28px" : "28px 40px 48px" })}
                  >
                    ${Glossary({})}
                  </div>`
                : !isAnalysisTab
                  ? html`<div style=${styles({ flex: 1, minHeight: 0 })}>
                      ${DataTable({ externalFilters: null, externalColumns: null, externalFreeText: undefined, externalFilterDisplay: null, onClearSelection: clearAll, hidePresets: true, onResult: (t, u) => (this.liveCount = u ?? t) })}
                    </div>`
                  : view === "story"
                    ? html`<div
                        class="ed-scroll"
                        style=${styles({ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? "20px 16px 32px" : "44px 56px 64px" })}
                      >
                        ${StoryView({ area: activeTab, onJumpToAnalyst, noMandatoryDegreeIdentified: dataStatus?.noMandatoryDegreeIdentified })}
                      </div>`
                    : html`
                        ${
                          tableVisible && meta
                            ? html`<div class="analysis-list-heading">
                                <div>
                                  ${Eyebrow({ color: A.deep, children: html`${meta.label} analysis` })}
                                  <h1>${hero?.headline}</h1>
                                </div>
                                <button
                                  type="button"
                                  aria-expanded=${analysisOpen}
                                  aria-controls="analysis-details"
                                  @click=${() => (this.analysisOpen = !this.analysisOpen)}
                                >
                                  ${analysisOpen ? "Hide analysis" : "Show analysis"}
                                  <span class="analysis-disclosure-arrow" aria-hidden="true"></span>
                                </button>
                              </div>`
                            : null
                        }
                        <div
                          id="analysis-details"
                          ?hidden=${tableVisible && !analysisOpen}
                          class="ed-scroll"
                          style=${styles({ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? "16px 14px 20px" : embedded || tableVisible ? "16px 24px 24px" : "28px 40px 36px" })}
                        >
                          ${
                            meta
                              ? html`<div
                                  style=${styles({ maxWidth: 880, marginBottom: isMobile || embedded || tableVisible ? 18 : 28 })}
                                >
                                  ${
                                    !tableVisible
                                      ? html`
                                          ${Eyebrow({ color: A.deep, children: html`${meta.label} analysis` })}
                                          <h1
                                            style=${styles({ fontFamily: "var(--font-display)", fontWeight: 500, fontSize: embedded ? "clamp(1.35rem, 2.4vw, 2rem)" : isMobile ? "clamp(1.4rem, 6vw, 1.9rem)" : "clamp(1.9rem, 3.1vw, 2.7rem)", lineHeight: 1.1, letterSpacing: "-0.022em", color: "var(--fg-1)", margin: "8px 0 10px", fontVariationSettings: '"opsz" 48', textWrap: "balance" })}
                                          >
                                            ${hero?.headline ?? "\u00a0"}
                                          </h1>
                                        `
                                      : null
                                  }
                                  <p
                                    style=${styles({ fontFamily: "var(--font-serif)", fontSize: isMobile ? 14 : embedded || tableVisible ? 15 : 17, lineHeight: 1.55, color: "var(--fg-2)", margin: 0, maxWidth: "66ch" })}
                                  >
                                    ${hero?.subhead}
                                  </p>
                                </div>`
                              : null
                          }
                          ${SectionAnalysis({ area: activeTab, onStepSelect: handleStepSelect, onCustomFilters: handleCustomFilters, activeStepId, isCustom, customFilters: isCustom ? tableFilters : null, selectionNonce, liveCount, onFunnel: (items) => (this.funnel = items), autoSelectId: jump?.id ?? null, autoSelectNonce: jump?.nonce })}
                        </div>

                        ${
                          tableVisible && analysisOpen
                            ? html`<div
                                @mousedown=${onDragStart}
                                @touchstart=${onDragStart}
                                title="Drag to resize the table"
                                style=${styles({
                                  flexShrink: 0,
                                  height: isMobile ? 18 : 10,
                                  cursor: "row-resize",
                                  background: "var(--paper-1)",
                                  borderTop: "1px solid var(--border-hair)",
                                  borderBottom: "1px solid var(--border-hair)",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  touchAction: "none",
                                })}
                                @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
                                  e.currentTarget.style.background = "var(--paper-2)";
                                }}
                                @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
                                  e.currentTarget.style.background = "var(--paper-1)";
                                }}
                              >
                                <div
                                  style=${styles({ width: isMobile ? 56 : 44, height: isMobile ? 4 : 3, borderRadius: 999, background: "var(--paper-3)" })}
                                ></div>
                              </div>`
                            : null
                        }
                        ${
                          tableVisible
                            ? html`<div
                                style=${styles({
                                  flex: analysisOpen ? "0 0 auto" : "1 1 0",
                                  height: analysisOpen ? tableHeight : undefined,
                                  maxHeight: analysisOpen ? "calc(100% - 160px)" : undefined,
                                  minHeight: 0,
                                  display: "flex",
                                  flexDirection: "column",
                                  background: "var(--paper-0)",
                                })}
                              >
                                <div
                                  style=${styles({
                                    display: "flex",
                                    alignItems: "baseline",
                                    justifyContent: "space-between",
                                    gap: isMobile ? 8 : 16,
                                    padding: isMobile ? "8px 14px 6px" : "10px 20px 8px",
                                    flexWrap: "wrap",
                                  })}
                                >
                                  <div
                                    style=${styles({ display: "flex", alignItems: "baseline", gap: isMobile ? 6 : 10, flexWrap: "wrap" })}
                                  >
                                    ${Eyebrow({ color: A.deep, children: html`The data` })}
                                    <span
                                      style=${styles({ fontFamily: "var(--font-display)", fontSize: isMobile ? 16 : 18, fontWeight: 500, color: "var(--fg-1)" })}
                                      >${liveCount == null ? "—" : liveCount.toLocaleString()}</span
                                    >
                                    <span
                                      style=${styles({ fontFamily: "var(--font-serif)", fontSize: isMobile ? 12 : 14, fontStyle: "italic", color: "var(--fg-3)" })}
                                      >jobs match ${isCustom ? "your custom filter" : "this selection"}</span
                                    >
                                  </div>
                                  ${
                                    filterLabel
                                      ? html`<button
                                          @click=${clearAll}
                                          style=${styles({ fontFamily: "var(--font-sans)", fontSize: 12, color: "var(--fg-3)", background: "transparent", border: "1px solid var(--border-hard)", borderRadius: "var(--radius-md)", padding: "5px 11px", cursor: "pointer" })}
                                        >
                                          × Clear selection
                                        </button>`
                                      : null
                                  }
                                </div>
                                <div
                                  style=${styles({ flex: 1, minHeight: 0, borderTop: "1px solid var(--border-hair)" })}
                                >
                                  ${DataTable({ externalFilters: tableFilters, externalColumns: tableColumns, externalFreeText: undefined, externalFilterDisplay: tableFilterDisplay, onClearSelection: clearAll, hidePresets: true, onResult: (t, u) => (this.liveCount = u ?? t) })}
                                </div>
                              </div>`
                            : null
                        }
                      `
            }
          </main>
        </div>
      </div>
      ${GlossaryDrawer({ open: glossaryPanel.open && activeTab !== "glossary", target: glossaryPanel.target, nonce: glossaryPanel.nonce, onClose: closeGlossary })}
    `;
  }
}
