import { LitElement, css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";

@customElement("yp-skills-first-records")
export class YpSkillsFirstRecords extends LitElement {
  @property({ type: Number }) groupId = 0;
  @property({ attribute: false }) runs: YpWorkflowRun[] = [];
  @property() runId = "";
  @property({ attribute: false }) view?: YpPackageView;
  @property() stage?: string;

  static override styles = css`
    :host {
      display: block;
      min-width: 0;
    }
    .bar {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
      align-items: center;
      margin: 6px 0;
      font: inherit;
    }
    label {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    select {
      min-width: 0;
      font: inherit;
      background: var(--md-sys-color-surface, #fff);
      color: inherit;
      border-radius: 8px;
      border: 1px solid var(--md-sys-color-outline, #bcb4c9);
      padding: 4px 7px;
    }
    a {
      margin-inline-start: auto;
      color: var(--md-sys-color-primary, #514573);
    }
    small {
      color: var(--md-sys-color-on-surface-variant, #52505a);
    }
    iframe {
      display: block;
      width: 100%;
      height: 85vh;
      min-height: 520px;
      border: 1px solid #d6d4cc;
      border-radius: 10px;
      box-sizing: border-box;
    }
  `;
  override render() {
    const run = this.runs.find((r) => r.id === this.runId) ?? this.runs[0];
    if (!run) return html`<p>No runs yet.</p>`;
    const stage = this.stage;
    const path = `/api/live-workflows/groups/${this.groupId}/runs/${encodeURIComponent(run.id)}/analyzer/view`;
    const current = run.nodeIds.find(
      (id) => run.nodeStates[id]?.status === "running",
    );
    const progress = current && run.nodeStates[current];
    return html`<div class="bar">
        <label
          >Run<select
            aria-label="Analysis run"
            @change=${(e: Event) =>
              this.dispatchEvent(
                new CustomEvent("workflow-run-selected", {
                  detail: (e.target as HTMLSelectElement).value,
                  bubbles: true,
                  composed: true,
                }),
              )}
          >
            ${this.runs.map((r) => html`<option value=${r.id} ?selected=${r.id === run.id}>${r.mode} · ${r.status} · ${r.id.slice(0, 8)}</option>`)}
          </select></label
        >
        ${stage ? html`<small>Showing completed ${run.graph.nodes.find((n) => n.id === stage)?.label ?? stage} output</small>` : nothing}
        ${progress && current ? html`<small>${run.graph.nodes.find((n) => n.id === current)?.label ?? current} · ${progress.processed} of ${progress.total} processed · ${run.status}</small>` : nothing}
        ${stage ? html`<a href=${path} target="_blank" rel="noopener">Open full page ↗</a>` : nothing}
      </div>
      ${
        stage
          ? html`<iframe
              title="Skills-First Analyzer"
              src=${path + "?stage=" + encodeURIComponent(run.stageOutputs![stage].checksum)}
            ></iframe>`
          : html`<p>No completed stage data is available for this view yet.</p>`
      }`;
  }
}
