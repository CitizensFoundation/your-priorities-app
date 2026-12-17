import {
  LitElement,
  css,
  html,
  nothing,
  type PropertyValues,
  type CSSResultGroup,
} from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { LiveWorkflowApi, LiveWorkflowApiError } from "./api.js";

type Detail = {
  stageStamp: string;
  record: YpViewRecord;
  related: YpViewRecord[];
  more: boolean;
};
function display(value: YpViewValue | undefined) {
  if (value == null || value === "") return "Not established";
  return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
}
function fieldValue(key: string, value: YpViewValue) {
  if (
    /url$/i.test(key) &&
    typeof value === "string" &&
    /^https?:\/\//i.test(value)
  )
    return html`<a href=${value} target="_blank" rel="noopener noreferrer"
      >${value}</a
    >`;
  return display(value);
}

@customElement("yp-package-records")
export class YpPackageRecords extends LitElement {
  @property({ type: Number }) groupId = 0;
  @property({ attribute: false }) runs: YpWorkflowRun[] = [];
  @property() runId = "";
  @property() stage?: string;
  @property({ attribute: false }) view!: YpPackageView;
  @state() protected page?: YpRecordPage;
  @state() protected filters: Record<string, YpViewValue> = {};
  @state() protected search = "";
  @state() private sort = "";
  @state() private descending = false;
  @state() private offset = 0;
  @state() private detail?: Detail;
  @state() protected error = "";
  @state() private busy = false;
  private requestId = 0;
  private detailId = 0;
  private stamp = "";
  private scope = "";
  protected get selected() {
    return (
      this.runs.find((r) => r.id === this.runId) ??
      [...this.runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    );
  }
  protected get definition() {
    return this.page?.view ?? this.view;
  }
  protected get columns() {
    return this.definition.fields.slice(0, 4).map((f) => f.key);
  }
  protected get filterKeys() {
    return this.definition.filters;
  }
  protected label(key: string) {
    return this.definition.fields.find((f) => f.key === key)?.label ?? key;
  }
  protected leadingContent(): unknown {
    return nothing;
  }

  override updated(_changed: PropertyValues) {
    const run = this.selected;
    const scope = JSON.stringify([
      this.groupId,
      run?.id,
      this.view,
      this.stage,
    ]);
    if (this.scope !== scope) {
      this.scope = scope;
      this.filters = {};
      this.search = "";
      this.sort = "";
      this.descending = false;
      this.offset = 0;
      this.page = undefined;
      this.detail = undefined;
      this.detailId++;
      this.requestId++;
      this.busy = false;
      this.error = "";
    }
    const stamp = JSON.stringify([
      scope,
      run?.status,
      Object.entries(run?.stageOutputs ?? {}).map(([id, out]) => [
        id,
        out.checksum,
      ]),
    ]);
    if (stamp !== this.stamp) {
      this.stamp = stamp;
      if (run && this.stage) void this.load();
    }
  }

  private resetQuery() {
    this.search = "";
    this.sort = "";
    this.descending = false;
    this.apply({});
  }

  private async load(reopenId?: string) {
    const run = this.selected;
    if (!run || !this.stage) return;
    const token = ++this.requestId;
    this.busy = true;
    this.error = "";
    this.detail = undefined;
    this.detailId++;
    const query = new URLSearchParams({
      filters: JSON.stringify(this.filters),
      search: this.search.slice(0, 200),
      direction: this.descending ? "desc" : "asc",
      offset: String(this.offset),
    });
    if (this.sort) query.set("sort", this.sort);
    try {
      const result = await new LiveWorkflowApi(
        this.groupId,
      ).request<YpRecordPage>(`/runs/${run.id}/records?${query}`);
      if (token === this.requestId) this.page = result;
    } catch (e) {
      if (token === this.requestId) {
        this.page = undefined;
        this.error = (e as Error).message;
      }
    } finally {
      if (token === this.requestId) this.busy = false;
    }
    if (
      token === this.requestId &&
      reopenId &&
      this.page?.rows.some((row) => row.recordId === reopenId)
    )
      await this.openRecord(reopenId, false, false);
  }

  protected apply(filters: Record<string, YpViewValue>) {
    this.filters = filters;
    this.offset = 0;
    void this.load();
  }
  private async openRecord(recordId: string, more = false, retry = true) {
    const token = ++this.detailId,
      run = this.selected;
    if (!run || this.busy || !this.page) return;
    const page = this.page;
    const previous = more ? (this.detail?.related ?? []) : [];
    if (!more) this.detail = undefined;
    this.error = "";
    try {
      const detail = await new LiveWorkflowApi(this.groupId).request<Detail>(
        `/runs/${run.id}/records/${encodeURIComponent(recordId)}?offset=${previous.length}`,
      );
      if (token !== this.detailId || page !== this.page) return;
      if (detail.stageStamp !== page.stageStamp) {
        // The server may publish a new stage before the workspace event
        // arrives. Reload the list and restart evidence at offset zero.
        await this.load(retry ? recordId : undefined);
        return;
      }
      this.detail = { ...detail, related: [...previous, ...detail.related] };
    } catch (e) {
      if (token !== this.detailId) return;
      // A replacement stage can also remove the selected record entirely.
      if (e instanceof LiveWorkflowApiError && e.status === 404) {
        await this.load();
        return;
      }
      this.error = (e as Error).message;
    }
  }

  private details() {
    if (!this.detail) return nothing;
    const { record, related, more } = this.detail;
    const fields = (r: YpViewRecord) =>
      r.recordType === this.definition.recordType
        ? this.definition.fields
        : (this.definition.children.find((c) => c.recordType === r.recordType)
            ?.fields ?? []);
    const values = (r: YpViewRecord) =>
      html`<dl>
        ${fields(r).map(
          (f) =>
            html`<dt>${f.label}</dt>
              <dd>${fieldValue(f.key, r.data[f.key])}</dd>`,
        )}
      </dl>`;
    return html`<section class="detail" aria-label="Record detail">
      <button
        class="close"
        @click=${() => {
          this.detailId++;
          this.detail = undefined;
        }}
      >
        Close detail
      </button>
      <h3>${display(record.data[this.columns[0]])}</h3>
      ${values(record)}
      ${[
        ...this.definition.children,
        {
          recordType: this.definition.recordType,
          label: "Additional source records",
        },
      ].map((c) => {
        const items = related.filter((r) => r.recordType === c.recordType);
        return items.length
          ? html`<h4>${c.label}</h4>
              ${items.map((r) => html`<article>${values(r)}</article>`)}`
          : nothing;
      })}
      ${more ? html`<button @click=${() => this.openRecord(record.recordId, true)}>More evidence</button>` : nothing}
    </section>`;
  }

  static override styles: CSSResultGroup = css`
    :host {
      display: block;
      color: var(--md-sys-color-on-surface, inherit);
      font-family: inherit;
    }
    .toolbar,
    .chips,
    .actions,
    .areas {
      display: flex;
      align-items: end;
      gap: 0.65rem;
      flex-wrap: wrap;
      margin: 0.8rem 0;
    }
    label,
    dt,
    .muted {
      font-size: 0.85em;
    }
    label {
      display: grid;
      gap: 0.22rem;
    }
    button,
    select,
    input {
      font: inherit;
      color: inherit;
      background: var(--md-sys-color-surface, #fff);
      border: 1px solid var(--md-sys-color-outline, #777);
      border-radius: 0.5rem;
      padding: 0.4rem 0.65rem;
    }
    button {
      cursor: pointer;
    }
    button:disabled {
      opacity: 0.5;
      cursor: default;
    }
    button[aria-pressed="true"] {
      background: var(--md-sys-color-secondary-container, #d6e7e1);
      color: var(--md-sys-color-on-secondary-container, #14352b);
    }
    h3,
    h4,
    p {
      margin: 0.65rem 0;
    }
    .facts {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
      gap: 0.5rem;
    }
    .facts button {
      text-align: left;
      padding: 0.7rem;
    }
    .facts strong {
      display: block;
      font-size: 1.5rem;
    }
    .scroll {
      overflow: auto;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      text-align: left;
    }
    td,
    th {
      padding: 0.55rem;
      border-bottom: 1px solid var(--md-sys-color-outline-variant, #ccd3cf);
    }
    .link {
      border: 0;
      padding: 0;
      text-align: left;
      text-decoration: underline;
      background: transparent;
      color: var(--md-sys-color-primary, #20584a);
    }
    a {
      color: var(--md-sys-color-primary, #20584a);
    }
    .detail,
    article {
      border: 1px solid var(--md-sys-color-outline-variant, #ccd3cf);
      border-radius: 0.75rem;
      padding: 0.8rem;
      margin: 0.6rem 0;
    }
    .close {
      float: right;
    }
    dl {
      display: grid;
      grid-template-columns: minmax(7rem, 1fr) 3fr;
      gap: 0.4rem;
      margin: 0.75rem 0;
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
    dt {
      font-weight: 600;
    }
  `;
  override render() {
    if (!this.view) return nothing;
    const run = this.selected,
      page = this.stage ? this.page : undefined;
    return html`<div class="toolbar">
        <label
          >Run<select
            aria-label="Analysis run"
            .value=${run?.id ?? ""}
            @change=${(e: Event) =>
              this.dispatchEvent(
                new CustomEvent("workflow-run-selected", {
                  detail: (e.target as HTMLSelectElement).value,
                  bubbles: true,
                  composed: true,
                }),
              )}
          >
            ${this.runs.map((r) => html`<option value=${r.id} ?selected=${r.id === run?.id}>${r.mode} · ${r.status} · ${r.id.slice(0, 8)}</option>`)}
          </select></label
        >
        ${page?.stage ? html`<span class="muted">Showing completed ${run?.graph.nodes.find((n) => n.id === page.stage)?.label ?? page.stage} output</span>` : nothing}
      </div>
      ${run ? nothing : html`<p>No runs yet.</p>`}
      ${
        this.error
          ? html`<p role="alert">
              ${this.error}
              <button @click=${() => this.load()}>Retry</button>
              <button @click=${() => this.resetQuery()}>
                Reset search and filters
              </button>
            </p>`
          : nothing
      }
      ${this.busy ? html`<p role="status">Loading records…</p>` : nothing}
      ${run && (!this.stage || (page && !page.stage)) ? html`<p>No completed stage data is available for this view yet.</p>` : nothing}
      ${
        page?.stage
          ? html`${this.leadingContent()}
              <form
                class="toolbar"
                @submit=${(e: Event) => {
                  e.preventDefault();
                  this.offset = 0;
                  void this.load();
                }}
              >
                <label
                  >Search records<input
                    name="search"
                    maxlength="200"
                    type="search"
                    .value=${this.search}
                    @input=${(e: Event) => (this.search = (e.target as HTMLInputElement).value)} /></label
                ><button>Search</button>
                <label
                  >Sort by<select
                    @change=${(e: Event) => {
                      this.sort = (e.target as HTMLSelectElement).value;
                      this.offset = 0;
                      void this.load();
                    }}
                  >
                    ${this.definition.sorts.map((f) => html`<option value=${f} ?selected=${f === (this.sort || this.definition.sorts[0])}>${this.label(f)}</option>`)}
                  </select></label
                ><button
                  type="button"
                  @click=${() => {
                    this.descending = !this.descending;
                    this.offset = 0;
                    void this.load();
                  }}
                >
                  ${this.descending ? "Descending" : "Ascending"}
                </button>
              </form>
              <div class="chips">
                ${this.filterKeys.map(
                  (key) =>
                    html`<label
                      >${this.label(key)}<select
                        @change=${(e: Event) => {
                          const v = (e.target as HTMLSelectElement).value,
                            filters = { ...this.filters };
                          if (v) filters[key] = JSON.parse(v);
                          else delete filters[key];
                          this.apply(filters);
                        }}
                      >
                        <option value="" ?selected=${!(key in this.filters)}>
                          All
                        </option>
                        ${
                          key in this.filters &&
                          !page.facets.some(
                            (f) =>
                              f.field === key && f.value === this.filters[key],
                          )
                            ? html`<option
                                selected
                                value=${JSON.stringify(this.filters[key])}
                              >
                                ${display(this.filters[key])} (0)
                              </option>`
                            : nothing
                        }
                        ${page.facets.filter((f) => f.field === key).map((f) => html`<option value=${JSON.stringify(f.value)} ?selected=${key in this.filters && this.filters[key] === f.value}>${display(f.value)} (${f.count})</option>`)}
                      </select></label
                    >`,
                )}
                ${Object.keys(this.filters).length ? html`<button @click=${() => this.apply({})}>Clear filters</button>` : nothing}
              </div>
              <p aria-live="polite">
                <strong
                  >${page.total} matching
                  ${this.definition.recordType}${page.total === 1 ? "" : "s"}</strong
                >
                ${Object.entries(this.filters).map(([k, v]) => html` · ${this.label(k)} = ${display(v)}`)}
              </p>
              <div class="scroll">
                <table>
                  <thead>
                    <tr>
                      ${this.columns.map((k) => html`<th>${this.label(k)}</th>`)}
                    </tr>
                  </thead>
                  <tbody>
                    ${page.rows.map(
                      (r) =>
                        html`<tr>
                          ${this.columns.map((k, i) => html`<td>${i === 0 ? html`<button class="link" @click=${() => this.openRecord(r.recordId)}>${display(r.data[k])}</button>` : display(r.data[k])}</td>`)}
                        </tr>`,
                    )}
                  </tbody>
                </table>
              </div>
              <div class="actions">
                <button
                  ?disabled=${!this.offset}
                  @click=${() => {
                    this.offset -= 25;
                    void this.load();
                  }}
                >
                  Previous
                </button>
                <button
                  ?disabled=${this.offset + 25 >= page.total}
                  @click=${() => {
                    this.offset += 25;
                    void this.load();
                  }}
                >
                  Next
                </button>
              </div>
              ${this.details()}`
          : nothing
      }`;
  }
}
