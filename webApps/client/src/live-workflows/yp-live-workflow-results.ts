import { LitElement, html, css, nothing, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { LiveWorkflowApi, dollars } from "./api.js";
import {
  modelReasoning,
  modelRoleLabel,
  modelServiceTier,
} from "./modelInfo.js";

@customElement("yp-live-workflow-results")
export class YpLiveWorkflowResults extends LitElement {
  @property({ type: Number }) groupId!: number;
  @property({ attribute: false }) runs: YpWorkflowRun[] = [];
  @property({ type: Number }) revision = 0;
  @property({ attribute: false }) runId = "";
  @state() private compare = "";
  @state() private search = "";
  @state() private filter = "all";
  @state() private offset = 0;
  @state() private page?: YpWorkflowResultPage;
  @state() private error = "";
  @state() private busy = false;
  private generation = 0;
  static override styles = css`
    :host {
      display: block;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: end;
    }
    label {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    select,
    input,
    button {
      font: inherit;
      padding: 8px;
    }
    article {
      border: 1px solid #8886;
      border-radius: 8px;
      padding: 12px;
      margin: 12px 0;
    }
    .compare {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 16px;
    }
    pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      max-height: 420px;
      overflow: auto;
    }
    .muted {
      opacity: 0.75;
    }
    [role="alert"] {
      color: #b3261e;
    }
    h4 {
      margin: 4px 0 12px;
    }
    .table-scroll {
      max-width: 100%;
      overflow-x: auto;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      font-size: 12px;
    }
    th,
    td {
      text-align: left;
      padding: 8px;
      border-bottom: 1px solid #8886;
      vertical-align: top;
      overflow-wrap: anywhere;
    }
    summary {
      cursor: pointer;
    }
    .findings {
      border: 1px solid #7293aa55;
      border-radius: 12px;
      background: #7293aa0c;
      padding: 14px;
      margin: 12px 0;
    }
    .findings dl {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 14px;
      margin: 12px 0;
    }
    .findings dt {
      font-size: 12px;
      opacity: 0.75;
    }
    .findings dd {
      margin: 4px 0 0;
      overflow-wrap: anywhere;
    }
    .findings details {
      margin-top: 12px;
    }
    .findings blockquote {
      border-left: 3px solid #7293aa66;
      margin: 10px 0;
      padding: 4px 12px;
      white-space: pre-wrap;
    }
    .findings p {
      overflow-wrap: anywhere;
    }
    .findings a {
      color: inherit;
      overflow-wrap: anywhere;
    }
  `;
  protected override updated(changed: PropertyValues) {
    if (changed.has("groupId")) {
      this.generation++;
      if (changed.get("groupId") !== undefined) this.runId = "";
      this.compare = "";
      this.page = undefined;
      this.offset = 0;
    }
    if (!this.runId && this.runs.length)
      this.runId =
        this.runs.find((r) => r.status === "completed")?.id ?? this.runs[0].id;
    if (changed.has("runId") && this.runId) {
      this.page = undefined;
      if (this.compare === this.runId) this.compare = "";
      this.offset = 0;
      this.dispatchEvent(
        new CustomEvent("workflow-run-selected", {
          detail: this.runId,
          bubbles: true,
          composed: true,
        }),
      );
    }
    if (
      changed.has("groupId") ||
      changed.has("revision") ||
      changed.has("runId") ||
      changed.has("compare")
    )
      void this.load();
  }
  override disconnectedCallback() {
    super.disconnectedCallback();
    this.generation++;
  }
  private async load() {
    if (!this.runId) return;
    const generation = ++this.generation;
    this.busy = true;
    this.error = "";
    try {
      const query = new URLSearchParams({
        offset: String(this.offset),
        limit: "20",
        search: this.search,
        filter: this.filter,
      });
      if (this.compare) query.set("compare", this.compare);
      const page = await new LiveWorkflowApi(
        this.groupId,
      ).request<YpWorkflowResultPage>(`/runs/${this.runId}/results?${query}`);
      if (generation === this.generation) this.page = page;
    } catch (error) {
      if (generation === this.generation) {
        this.page = undefined;
        this.error = error instanceof Error ? error.message : String(error);
      }
    } finally {
      if (generation === this.generation) this.busy = false;
    }
  }
  private runSummary(id: string) {
    const run = this.runs.find((r) => r.id === id);
    if (!run) return nothing;
    const models = [
      ...new Set(
        run.graph.nodes
          .filter((n) => run.nodeIds.includes(n.id))
          .flatMap((n) => Object.values(n.models)),
      ),
    ];
    return html`<p>
        ${run.mode} · ${run.inputCount} sampled/input parents ·
        ${dollars(run.spentMicros)} settled · ${dollars(run.reservedMicros)}
        reserved<br />Models: ${models.join(", ") || "none"}<br /><span
          class="muted"
          >Source ${run.sourceHash.slice(0, 12)} · ${run.status}</span
        >
      </p>
      <details>
        <summary>Models by agent</summary>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Agent</th>
                <th scope="col">Role</th>
                <th scope="col">Model</th>
                <th scope="col">Tier</th>
                <th scope="col">Reasoning</th>
              </tr>
            </thead>
            <tbody>
              ${run.graph.nodes
                .filter((node) => run.nodeIds.includes(node.id))
                .map((node) =>
                  Object.entries(node.models).map(
                    ([role, id]) =>
                      html`<tr>
                        <td>${node.label}</td>
                        <td>${modelRoleLabel(role)}</td>
                        <td>${id}</td>
                        <td>
                          ${modelServiceTier(
                            run.modelCatalog?.find((model) => model.id === id),
                          )}
                        </td>
                        <td>
                          ${modelReasoning(
                            node,
                            run.modelCatalog?.find((model) => model.id === id),
                          )}
                        </td>
                      </tr>`,
                  ),
                )}
            </tbody>
          </table>
        </div>
        <p class="muted">
          Saved run settings. Other roles inherit the processing model unless
          listed here.
        </p>
      </details>`;
  }
  private record(row: Record<string, YpWorkflowJson>) {
    return html`<h4>${String(row.name ?? row.id ?? "Result")}</h4>
      <p>
        ${String(row.status ?? "")}${row.parentId
          ? html` · Parent: ${String(row.parentName ?? row.parentId)} · Level:
            ${String(
              (row.level as Record<string, YpWorkflowJson> | undefined)?.name ??
                "",
            )}`
          : nothing}
      </p>
      ${this.skillsFirst(row)}
      ${row.rewrittenText
        ? html`<p><strong>Proposed rewrite</strong></p>
            <pre>${String(row.rewrittenText)}</pre>`
        : nothing}
      ${row.errors && Array.isArray(row.errors) && row.errors.length
        ? html`<p role="alert">${row.errors.join("; ")}</p>`
        : nothing}
      <details>
        <summary>Original, evidence and full record</summary>
        <pre>${JSON.stringify(row, null, 2)}</pre>
      </details>`;
  }
  private researchCoverage(value: unknown) {
    const object = (item: unknown): Record<string, unknown> =>
      item && typeof item === "object" && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : {};
    const strings = (item: unknown) =>
      Array.isArray(item)
        ? item.filter((text): text is string => typeof text === "string")
        : [];
    const stages = Object.entries(object(object(value).research));
    if (!stages.length) return nothing;
    return html`<h5>Research coverage</h5>
      ${stages.map(([id, raw]) => {
        const stage = object(raw),
          review = object(stage.review);
        const label =
          id === "licenses"
            ? "License and degree research"
            : id === "education"
              ? "Education and statute research"
              : id;
        const gaps = [
          ...new Set([
            ...strings(stage.gaps),
            ...strings(stage.conflicts),
            ...strings(review.issues),
          ]),
        ];
        const sources = Array.isArray(stage.sources)
          ? stage.sources.map(object)
          : [];
        const citations = Array.isArray(stage.citations)
          ? stage.citations.length
          : 0;
        return html`<details>
          <summary>
            ${label} ·
            ${stage.status === "known" ? "Evidence reviewed" : "Needs review"}
          </summary>
          <p>
            ${sources.length} ${sources.length === 1 ? "source" : "sources"}
            checked · ${citations}
            ${citations === 1 ? "cited excerpt" : "cited excerpts"}
          </p>
          ${object(stage.limits).exhausted === true
            ? html`<p class="muted">
                Configured research limit reached. Unresolved findings need
                further research or review.
              </p>`
            : nothing}
          ${gaps.length
            ? html`<ul>
                ${gaps.map((gap) => html`<li>${gap}</li>`)}
              </ul>`
            : nothing}
          ${sources.map(
            (source) =>
              html`<p>
                ${typeof source.url === "string" &&
                /^https?:\/\//i.test(source.url)
                  ? html`<a
                      href=${source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      >${String(source.title || source.url)}</a
                    >`
                  : String(source.title ?? "Source")}
                ${source.truncated === true
                  ? " · Incomplete document"
                  : nothing}
                ${source.jurisdictionMatches === false
                  ? " · Different jurisdiction"
                  : nothing}
                ${source.authority === "secondary"
                  ? " · Secondary source"
                  : nothing}
              </p>`,
          )}
        </details>`;
      })}`;
  }
  private documentFindings(row: Record<string, YpWorkflowJson>) {
    const object = (
      value: YpWorkflowJson | undefined,
    ): Record<string, YpWorkflowJson> =>
      value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const assessment = object(object(row.analysis).documentRequirements);
    if (assessment.scope !== "supplied_description_only") return nothing;
    const labels: Record<string, string> = {
      required: "Stated as required",
      preferred: "Stated as preferred",
      alternative: "Stated as an alternative",
      conditional: "Conditional on the position or specialty",
      explicitly_not_required: "Explicitly stated as not required",
      not_stated: "Not stated in this description",
      unclear: "Unclear from this description",
    };
    return html`<details>
      <summary>What the supplied description states</summary>
      <p>
        This assessment describes the uploaded text. External requirements and
        their applicability are reviewed separately under License and legal
        research.
      </p>
      ${[
        ["degree", "Education"],
        ["license", "Licensing"],
      ].map(([key, title]) => {
        const finding = object(assessment[key]);
        return html`<p>
            <strong>${title}:</strong> ${labels[String(finding.statement)] ??
            "Not assessed"}
          </p>
          <p>
            ${typeof finding.explanation === "string"
              ? finding.explanation
              : ""}
          </p>`;
      })}
    </details>`;
  }
  private skillsFirst(row: Record<string, YpWorkflowJson>) {
    if (
      !row.degreeAnalysis ||
      typeof row.degreeAnalysis !== "object" ||
      Array.isArray(row.degreeAnalysis)
    )
      return nothing;
    const job = row as unknown as Partial<YpSkillsFirstJobDescription>;
    const degree = job.degreeAnalysis!,
      status = degree.degreeRequirementStatus;
    const license = degree.professionalLicenseRequirement;
    const preference = (row.analysis as { desirable?: { evidence?: unknown } } | undefined)
      ?.desirable?.evidence;
    const preferencePassages = Array.isArray(preference)
      ? preference.filter((item): item is string => typeof item === "string")
      : degree.degreePreferenceQuote ? [degree.degreePreferenceQuote] : [];
    const checks = Object.values(degree.validationChecks ?? {});
    const count = (value: string) =>
      checks.filter((check) => check === value).length;
    const passed = count("pass"),
      failed = count("fail"),
      notApplicable = count("n/a"),
      unknown = count("unknown");
    const notChecked = Math.max(
      0,
      9 - passed - failed - notApplicable - unknown,
    );
    const validationSummary =
      notChecked === 9
        ? "Not checked (9 checks)"
        : [
            `${passed} passed`,
            `${failed} failed`,
            `${notApplicable} not applicable`,
            ...(unknown ? [`${unknown} unknown`] : []),
            ...(notChecked ? [`${notChecked} not checked`] : []),
          ].join(" · ");
    const value = (item: unknown) =>
      item === null || item === undefined || item === ""
        ? "Unknown"
        : typeof item === "boolean"
          ? item
            ? "Yes"
            : "No"
          : String(item);
    const fields = (items: [string, unknown][]) =>
      html`<dl>
        ${items.map(
          ([label, item]) =>
            html`<div>
              <dt>${label}</dt>
              <dd>${value(item)}</dd>
            </div>`,
        )}
      </dl>`;
    const source = (url: string) =>
      /^https?:\/\//i.test(url)
        ? html`<a href=${url} target="_blank" rel="noopener noreferrer"
            >${url}</a
          >`
        : url;
    return html`<section class="findings" aria-label="Skills First findings">
      <strong>Skills First findings</strong>
      ${this.documentFindings(row)}
      ${fields([
        ["Unique ID", job.uniqueId],
        ["Title code", job.titleCode],
        ["Highest stated education", degree.maximumDegreeRequirement],
        ["Degree mandatory", status?.isDegreeMandatory],
        ["Degree desirable", status?.isDegreeDesirable],
        ["Alternative qualifications", status?.hasAlternativeQualifications],
        ["License required", license?.isLicenseRequired],
        ["Consistency checks", validationSummary],
      ])}
      <details>
        <summary>Degree paths and evidence</summary>
        ${fields([
          ["Needs college degree", degree.needsCollegeDegree],
          ["Multiple qualification paths", status?.multipleQualificationPaths],
          ["Degree absolutely required", status?.isDegreeAbsolutelyRequired],
          ["Substitution possible", status?.substitutionPossible],
        ])}
        ${degree.educationRequirements?.map(
          (requirement) =>
            html`<p>
                <strong>${requirement.type}</strong> ·
                ${requirement.requirementStatus ??
                (requirement.isMandatory === true
                  ? "mandatory"
                  : "Status unknown")}
              </p>
              <blockquote>${requirement.evidenceQuote}</blockquote>`,
        )}
        <p>
          <strong>Alternatives:</strong>
          ${status?.alternativeQualifications?.join("\n") || "Unknown"}
        </p>
        <p>
          ${degree.mandatoryStatusExplanations?.degreeRequirementExplanation ??
          "Degree explanation unavailable."}
        </p>
        ${[
          degree.mandatoryStatusExplanations?.bothTrueExplanation,
          degree.mandatoryStatusExplanations?.bothFalseExplanation,
        ]
          .filter(Boolean)
          .map((explanation) => html`<p>${explanation}</p>`)}
        ${preferencePassages.length
          ? html`<strong>Degree preference evidence</strong>
              ${preferencePassages.map((passage) => html`<blockquote>${passage}</blockquote>`)}`
          : nothing}
        <p>
          <strong>Barriers:</strong> ${degree.barriersToNonDegreeApplicants ??
          "Unknown"}
        </p>
      </details>
      <details>
        <summary>Consistency and readability</summary>
        ${fields(
          Object.entries(degree.validationChecks ?? {}).map(([key, check]) => [
            key.replace(/Consistency$/, "").replace(/([A-Z])/g, " $1"),
            check ?? "Not checked",
          ]),
        )}
        <p class="muted">
          These checks assess consistency with the supplied description, not
          completeness, accuracy percentage or legal verification. Unknown and
          missing checks are shown separately from failures and inapplicable
          checks.
        </p>
        ${fields([
          [
            "Estimated reading level",
            job.readingLevelGradeAnalysis?.readabilityLevel,
          ],
          [
            "Flesch–Kincaid grade",
            job.readabilityAnalysisTextTSNPM?.fleschKincaidGrade,
          ],
          [
            "Reading level matches education",
            job.readingLevelGradeAnalysis?.readingLevelMatchesDegreeRequirement,
          ],
        ])}
        <p>
          ${job.readingLevelGradeAnalysis?.readabilityLevelExplanation ??
          "Reading level explanation unavailable."}
        </p>
        ${job.readingLevelGradeAnalysis?.difficultPassages?.map(
          (quote) => html`<blockquote>${quote}</blockquote>`,
        )}
      </details>
      <details>
        <summary>License and legal research</summary>
        ${fields([
          ["License type", license?.licenseType],
          ["Issuing authority", license?.issuingAuthority],
          ["License requires a degree", license?.includesDegreeRequirement],
        ])}
        <p>${license?.licenseDescription ?? "License details unavailable."}</p>
        ${job.licenseComparisons?.length
          ? job.licenseComparisons.map(
              (comparison) => html`
                ${fields([
                  ["WVU profession", comparison.matchingWvuProfession],
                  ["WVU education", comparison.wvuEducationRequirement],
                  [
                    "Researched education",
                    comparison.researchEducationRequirement,
                  ],
                  [
                    "Manual minimum education",
                    comparison.manualMinimumEducationRequirement,
                  ],
                  ["Manual review required", comparison.requiresManualReview],
                ])}
                <p>${comparison.researchComparisonExplanation}</p>
                <p>${comparison.recommendedAction}</p>
                ${comparison.sourceUrl ? source(comparison.sourceUrl) : nothing}
              `,
            )
          : html`<p class="muted">No license comparison data supplied.</p>`}
        ${degree.deepResearchResults?.length
          ? degree.deepResearchResults.map(
              (research) => html`
                <p>
                  <strong>${research.jobTitle}</strong> ·
                  ${research.status === "known"
                    ? "Evidence reviewed"
                    : "Needs review"}
                </p>
                <p>
                  ${research.statedDegreeRequirement ??
                  "Degree requirement unknown"}
                </p>
                <p>${research.reasoning}</p>
                <blockquote>${research.evidenceQuote}</blockquote>
                ${source(research.sourceUrl)}
              `,
            )
          : html`<p class="muted">
              No legal research results. Missing research does not establish
              that a requirement is absent.
            </p>`}
        ${this.researchCoverage(row.analysis)}
      </details>
    </section>`;
  }
  override render() {
    return html`<h3>Review results</h3>
      <form
        class="controls"
        @submit=${(e: Event) => {
          e.preventDefault();
          this.offset = 0;
          void this.load();
        }}
      >
        <label
          >Result run<select
            .value=${this.runId}
            @change=${(e: Event) => {
              this.runId = (e.target as HTMLSelectElement).value;
              this.offset = 0;
            }}
          >
            ${this.runs.map(
              (r) =>
                html`<option value=${r.id} ?selected=${r.id === this.runId}>
                  ${r.mode} · ${r.status} · ${r.createdAt.slice(0, 16)} ·
                  ${r.id.slice(0, 8)}
                </option>`,
            )}
          </select></label
        >
        <label
          >Compare with<select
            .value=${this.compare}
            @change=${(e: Event) => {
              this.compare = (e.target as HTMLSelectElement).value;
            }}
          >
            <option value="" ?selected=${!this.compare}>No comparison</option>
            ${this.runs
              .filter((r) => r.id !== this.runId)
              .map(
                (r) =>
                  html`<option value=${r.id} ?selected=${r.id === this.compare}>
                    ${r.mode} · ${r.createdAt.slice(0, 16)} ·
                    ${r.id.slice(0, 8)}
                  </option>`,
              )}
          </select></label
        >
        <label
          >Search results<input
            .value=${this.search}
            maxlength="200"
            @input=${(e: Event) =>
              (this.search = (e.target as HTMLInputElement).value)}
        /></label>
        <label
          >Show<select
            .value=${this.filter}
            @change=${(e: Event) => {
              this.filter = (e.target as HTMLSelectElement).value;
              this.offset = 0;
              void this.load();
            }}
          >
            ${["all", "failed", "unknown", "children", "parents"].map(
              (f) => html`<option value=${f}>${f}</option>`,
            )}
          </select></label
        >
        <button ?disabled=${this.busy}>Search</button>
      </form>
      <div class="compare">
        <div>${this.runSummary(this.runId)}</div>
        ${this.compare
          ? html`<div>${this.runSummary(this.compare)}</div>`
          : nothing}
      </div>
      ${this.compare
        ? html`<p class="muted">
            Records match by stable ID. Changed inputs or level identities may
            have no match. Reverse the selected runs to inspect records unique
            to the comparison.
          </p>`
        : nothing}
      ${this.error ? html`<p role="alert">${this.error}</p>` : nothing}
      ${this.busy ? html`<p role="status">Loading results…</p>` : nothing}
      ${this.page
        ? html`<p role="status">
              ${this.page.available
                ? `${this.page.total} matching results`
                : "No review results yet. Older runs still have downloadable artifacts in Data."}
            </p>
            ${this.page.rows.map(
              (row) =>
                html`<article class="compare">
                  <div>${this.record(row.value)}</div>
                  ${this.compare
                    ? html`<div>
                        ${row.comparison
                          ? this.record(row.comparison)
                          : html`<p>No matching record in comparison run.</p>`}
                      </div>`
                    : nothing}
                </article>`,
            )}
            <div class="controls">
              <button
                ?disabled=${this.busy || !this.offset}
                @click=${() => {
                  this.offset = Math.max(0, this.offset - 20);
                  void this.load();
                }}
              >
                Previous results</button
              ><span
                >${this.page.total ? this.offset + 1 : 0}–${Math.min(
                  this.offset + 20,
                  this.page.total,
                )}
                of ${this.page.total}</span
              ><button
                ?disabled=${this.busy || this.offset + 20 >= this.page.total}
                @click=${() => {
                  this.offset += 20;
                  void this.load();
                }}
              >
                Next results
              </button>
            </div>`
        : nothing}`;
  }
}
