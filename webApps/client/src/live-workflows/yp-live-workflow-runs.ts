import { css, html, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import { live } from "lit/directives/live.js";
import { dollars } from "./api.js";
import { controlStyles, WorkflowElement } from "./workflow-controls.js";

export type RunCommand =
  | { type: "draft"; options: {
      mode: "trial" | "bulk";
      sampleCount: number;
      targetNodeId?: string;
      reuse?: { runId: string; fromNodeId: string };
    } }
  | { type: "start"; run: YpWorkflowRun; budgetMicros: number }
  | { type: "resume"; run: YpWorkflowRun; budgetMicros: number;
      nodeBudgets: Record<string, number>; nodeRecordBudgets: Record<string, number> }
  | { type: "pause" | "cancel"; run: YpWorkflowRun }
  | { type: "select"; assetIds: string[] }
  | { type: "close" };

const microDollars = 1_000_000;

@customElement("yp-live-workflow-runs")
export class YpLiveWorkflowRuns extends WorkflowElement {
  @property({ attribute: false }) workspace!: YpWorkflowState;
  @property({ attribute: false }) runs: YpWorkflowRun[] = [];
  @property({ attribute: false }) run?: YpWorkflowRun;
  @property({ attribute: false }) draft?: YpWorkflowRun;
  @property({ attribute: false }) assets: YpWorkflowAsset[] = [];
  @property({ attribute: false }) selectedAssets: string[] = [];
  // The full workspace keeps its status bar and stop controls above the tabs.
  @property({ type: Boolean }) showStatus = true;
  @property({ type: Boolean }) showOptions = true;
  @property({ type: Boolean }) operator = false;
  @property({ type: Boolean }) busy = false;

  @state() private sampleCount = 5;
  @state() private targetNodeId = "";
  @state() private reuseRunId = "";
  @state() private restartNodeId = "";
  @state() private confirmingCancel = false;
  @state() private invalidCap = false;

  static override styles = [controlStyles, css`
    .run {
      border-top: 1px solid var(--md-sys-color-outline-variant, #ddd);
      margin-top: 14px;
      padding-top: 14px;
    }
    .allowance {
      display: grid;
      margin-top: 14px;
      gap: 0 12px;
      grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
      align-items: end;
    }
    .allowance > :is(button, label:first-child) {
      grid-column: 1 / -1;
    }
    .estimate {
      padding: 14px;
      color: var(--md-sys-color-on-secondary-container, #26243c);
      background: var(--md-sys-color-secondary-container, #e8e7f4);
      border-radius: 12px;
      margin-top: 12px;
    }
    .estimate h3 { margin: 0; }
    .row label { flex: 1 1 12em; }
    .toolbar { margin-block: 10px; }
  `];

  private get enabledAgents() {
    return this.workspace.graph.nodes.filter(node => node.kind === "agent" && node.enabled);
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    if (changed.has("workspace") && this.workspace) {
      const agents = this.enabledAgents;
      const lostTarget = this.targetNodeId && !agents.some(node => node.id === this.targetNodeId);
      const lostRestart = this.restartNodeId && !agents.some(node => node.id === this.restartNodeId);
      if (lostTarget) this.targetNodeId = "";
      if (lostRestart) this.restartNodeId = "";
      if (lostTarget || lostRestart) this.closeEstimate();
    }
    if (changed.get("run")?.id !== this.run?.id && changed.has("run")) {
      this.confirmingCancel = false;
      this.invalidCap = false;
    }
    if (changed.has("draft") && changed.get("draft")?.id !== this.draft?.id)
      this.invalidCap = false;
    if (!this.operator || !this.showStatus) this.confirmingCancel = false;
  }

  private command(command: RunCommand) {
    if (!this.isConnected || (command.type !== "close" && (this.busy || !this.operator))) return;
    this.dispatchEvent(new CustomEvent<RunCommand>("workflow-run", { detail: command }));
  }

  private closeEstimate() {
    if (this.draft) this.command({ type: "close" });
  }

  private draftRun(mode: "trial" | "bulk") {
    this.command({ type: "draft", options: {
      mode, sampleCount: this.sampleCount,
      ...(this.targetNodeId ? { targetNodeId: this.targetNodeId } : {}),
      ...(this.reuseRunId
        ? { reuse: { runId: this.reuseRunId, fromNodeId: this.restartNodeId } }
        : {}),
    } });
  }

  private submit(event: SubmitEvent, run: YpWorkflowRun, type: "resume" | "start") {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (this.busy || !this.operator || !form.reportValidity()) return;
    const fields = new FormData(form);
    const read = (key: string) => Math.round(Number(fields.get(key)) * microDollars);
    const budgetMicros = read("cap");
    const budgets = (kind: string) => Object.fromEntries(
      run.nodeIds.flatMap((id) => {
        const key = `${kind}:${id}`;
        return fields.get(key) ? [[id, read(key)] as const] : [];
      }),
    );
    const nodeBudgets = budgets("node");
    const nodeRecordBudgets = budgets("record");
    this.invalidCap = [budgetMicros, ...Object.values(nodeBudgets), ...Object.values(nodeRecordBudgets)]
      .some(value => !Number.isSafeInteger(value) || value <= 0) || budgetMicros < run.spentMicros + run.reservedMicros;
    if (this.invalidCap) return;
    if (type === "resume" && run === this.run && run.status === "paused" && !run.completionPendingStop)
      this.command({ type, run, budgetMicros, nodeBudgets, nodeRecordBudgets });
    if (type === "start" && run === this.draft && run.status === "awaiting_approval" && run.estimate)
      this.command({ type, run, budgetMicros });
  }

  private mode(run: YpWorkflowRun) {
    return this.label(run.mode === "trial" ? "trialMode" : "bulkMode");
  }

  private status(run: YpWorkflowRun) {
    return this.label(run.status === "trial" ? "trialMode" : run.status === "failed" ? "runFailed" : run.status);
  }

  private estimate(run: YpWorkflowRun) {
    const { estimate } = run;
    if (!estimate || run.status !== "awaiting_approval")
      return html`<p role="alert">${this.label("missingEstimate")}</p>`;
    const { evidence } = estimate;
    return html`<form class="estimate" @submit=${(event: SubmitEvent) => this.submit(event, run, "start")}>
      <h3>${this.label("bulk")}</h3>
      <p>Revision ${run.revision} · ${run.assetIds.map(id => {
        const asset = this.assets.find(item => item.id === id);
        return asset ? `${asset.name} (version ${asset.version})` : id;
      }).join(", ")}</p>
      <p>
        ${this.label("records", { size: run.inputCount })} ·
        ${this.label("expected")} ${dollars(estimate.expectedMicros)} ·
        ${this.label("upper")} ${dollars(estimate.upperMicros)}
      </p>
      <p class="muted">${estimate.notes.join(" ")}</p>
      ${evidence ? html`<p>
        ${this.label("coverage")} ${(evidence.coverage * 100).toFixed(2)}% ·
        ${this.label("range")} ${dollars(evidence.minRecordMicros)}–${dollars(evidence.maxRecordMicros)} ·
        ${this.label("attributed")} ${(evidence.attributedCostFraction * 100).toFixed(0)}%
      </p>` : nothing}
      ${estimate.agents?.length ? html`<div class="table-scroll">
        <table>
          <thead><tr>
            <th>${this.label("agent")}</th>
            <th>${this.label("sampleCost")}</th>
            <th>${this.label("expected")}</th>
            <th>${this.label("upper")}</th>
          </tr></thead>
          <tbody>
            ${estimate.agents.map(agent => html`<tr>
              <td>${run.graph.nodes.find(n => n.id === agent.nodeId)?.label ?? agent.nodeId}</td>
              <td>${dollars(agent.sampleMicros)}</td>
              <td>${dollars(agent.expectedMicros)}</td>
              <td>${dollars(agent.upperMicros)}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>` : nothing}
      <label>${this.label("maxSpend")}
        <input name="cap" type="number" min="0.01" step="0.01" required
          ?disabled=${this.busy || !this.operator}
          .value=${String(Math.max(1, Math.ceil(estimate.upperMicros / 10000)) / 100)} />
      </label>
      <div class="toolbar">
        <button class="primary" ?disabled=${this.busy || !this.operator || Boolean(this.workspace.activeRunId)}>
          ${this.label("start")}
        </button>
        <button type="button" ?disabled=${this.busy} @click=${this.closeEstimate}>${this.label("close")}</button>
      </div>
    </form>`;
  }

  focusAllowance() {
    const cap = this.renderRoot.querySelector<HTMLInputElement>('.allowance input[name="cap"]');
    cap?.scrollIntoView({ block: "center" });
    cap?.focus({ preventScroll: true });
  }

  private resume(run: YpWorkflowRun) {
    if (run.completionPendingStop) return nothing;
    const disabled = this.busy || !this.operator;
    return html`<form class="resume allowance" @submit=${(event: SubmitEvent) => this.submit(event, run, "resume")}>
      <label>${this.label("totalCap")}
        <input name="cap" type="number" min=${String(Math.max(1, run.spentMicros + run.reservedMicros) / microDollars)}
          step="0.000001" required ?disabled=${disabled} .value=${String(run.budgetMicros / microDollars)} />
      </label>
      ${run.nodeIds.map(id => {
        const node = run.graph.nodes.find(n => n.id === id);
        const name = node?.label ?? id;
        const cap = run.nodeBudgets?.[id] ?? node?.budgetMicros;
        const recordCap = run.nodeRecordBudgets?.[id] ?? node?.recordBudgetMicros;
        return html`<label>${this.label("agentCap", { name })}
          <input name=${`node:${id}`} type="number" step="0.000001" min="0.000001" ?disabled=${disabled}
            .value=${cap === undefined ? "" : String(cap / microDollars)} placeholder=${this.label("applies")} />
        </label>
        <label>${this.label("parentCap", { name })}
          <input name=${`record:${id}`} type="number" min="0.000001" step="0.000001" ?disabled=${disabled}
            .value=${recordCap === undefined ? "" : String(recordCap / microDollars)} />
        </label>`;
      })}
      <button ?disabled=${disabled}>${this.label("resume")}</button>
    </form>`;
  }

  private current(run: YpWorkflowRun) {
    if (!this.showStatus) {
      return run.status === "paused" && run.id === this.workspace.activeRunId && this.operator
        ? this.resume(run) : nothing;
    }
    const disabled = this.busy || !this.operator || ["completed", "failed", "cancelled"].includes(run.status);
    return html`<p role="status">
      <strong>${this.mode(run)} · ${this.status(run)}</strong> ·
      ${this.label("records", { size: run.inputCount })} ·
      ${dollars(run.spentMicros)} / ${dollars(run.budgetMicros)}
    </p>
    ${run.error ? html`<p role="alert" class="error">${run.error}</p>` : nothing}
    <div class="toolbar">
      <button ?disabled=${disabled || run.status === "paused"} @click=${() => this.command({ type: "pause", run })}>
        ${this.label("pause")}
      </button>
      <button ?disabled=${disabled} aria-expanded=${this.confirmingCancel ? "true" : "false"}
        @click=${() => { this.confirmingCancel = !this.confirmingCancel; }}>
        ${this.label("cancel")}
      </button>
    </div>
    ${this.confirmingCancel && !disabled ? html`<div>
      <p role="alert">${this.label("cancelNotice")}</p>
      <div class="toolbar">
        <button @click=${() => { this.confirmingCancel = false; }}>${this.label("keepRun")}</button>
        <button @click=${() => {
          this.confirmingCancel = false;
          this.command({ type: "cancel", run });
        }}>${this.label("confirmCancel")}</button>
      </div>
    </div>` : nothing}
    ${run.status === "paused" ? this.resume(run) : nothing}`;
  }

  override render() {
    if (!this.workspace) return nothing;
    const agents = this.enabledAgents;
    const reuseSource = this.runs.find(run => run.id === this.reuseRunId);
    const disabled = !this.operator || this.busy;
    const cannotStart = disabled || !agents.length || !this.selectedAssets.length || Boolean(this.workspace.activeRunId) ||
      Boolean(this.reuseRunId && (!reuseSource || !this.restartNodeId));
    const reuse = this.run?.reuse;
    return html`<section class="run" ?hidden=${!this.showOptions}>
      <slot name="heading"></slot>
      <div class="row">
        <label>${this.label("trialRecords")}
          <input type="number" min="1" max="20" .value=${String(this.sampleCount)} ?disabled=${disabled}
            @change=${(event: Event) => {
              const input = event.target as HTMLInputElement;
              this.sampleCount = Math.max(1, Math.min(20, Math.trunc(input.valueAsNumber || 5)));
              input.value = String(this.sampleCount);
              this.closeEstimate();
            }} />
        </label>
        <label>${this.label("scope")}
          <select ?disabled=${disabled} @change=${(event: Event) => {
            this.targetNodeId = (event.target as HTMLSelectElement).value;
            this.closeEstimate();
          }}>
            <option value="" .selected=${live(!this.targetNodeId)}>${this.label("whole")}</option>
            ${agents.map(node => html`<option value=${node.id} .selected=${live(node.id === this.targetNodeId)}>
              ${this.label("through", { agent: node.label })}
            </option>`)}
          </select>
        </label>
      </div>
      <details class="reuse-settings">
        <summary>${this.label("reuse")}</summary>
        <p>${this.label("reuseHelp")}</p>
        <label>${this.label("completedRun")}
          <select ?disabled=${disabled} @change=${(event: Event) => {
            this.reuseRunId = (event.target as HTMLSelectElement).value;
            const previous = this.runs.find(run => run.id === this.reuseRunId);
            if (previous) {
              this.sampleCount = Math.max(1, Math.min(20, previous.inputCount));
              this.command({ type: "select", assetIds: [...previous.assetIds] });
            }
            this.restartNodeId = "";
            this.closeEstimate();
          }}>
            <option value="">${this.label("startFresh")}</option>
            ${this.runs.filter(run => run.status === "completed" && run.stageOutputs && !run.reservedMicros)
              .map(run => html`<option value=${run.id} ?selected=${run.id === this.reuseRunId}>
                ${this.mode(run)} · ${run.id.slice(0, 8)} · ${this.label("records", { size: run.inputCount })}
              </option>`)}
          </select>
        </label>
        <label>${this.label("restartAgent")}
          <select ?disabled=${disabled || !this.reuseRunId} @change=${(event: Event) => {
            this.restartNodeId = (event.target as HTMLSelectElement).value;
            this.closeEstimate();
          }}>
            <option value="" .selected=${live(!this.restartNodeId)}>${this.label("selectAgent")}</option>
            ${agents.map(node => html`<option value=${node.id} .selected=${live(node.id === this.restartNodeId)}>${node.label}</option>`)}
          </select>
        </label>
      </details>
      ${reuse ? html`<p class="muted">${this.label("reused", {
        nodes: reuse.nodeIds.join(", "), id: reuse.runId.slice(0, 8), amount: dollars(reuse.historicalMicros),
      })}</p>` : nothing}
      <div class="toolbar">
        <button ?disabled=${cannotStart || reuseSource?.mode === "bulk"} @click=${() => this.draftRun("trial")}>
          ${this.label("trial", { size: this.sampleCount })}
        </button>
        <button ?disabled=${cannotStart || reuseSource?.mode === "trial"} @click=${() => this.draftRun("bulk")}>
          ${this.label("estimate")}
        </button>
        <slot name="files"><span class="muted">${this.label("files", { size: this.selectedAssets.length })}</span></slot>
      </div>
      ${this.draft ? keyed(this.draft.id, this.estimate(this.draft)) : nothing}
    </section>
    ${this.run ? keyed(this.run.id, this.current(this.run)) : nothing}
    ${this.invalidCap ? html`<p role="alert" class="error">${this.label("invalidCap")}</p>` : nothing}`;
  }
}
