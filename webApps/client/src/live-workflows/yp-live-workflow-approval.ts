import { css, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import { controlStyles, WorkflowElement } from "./workflow-controls.js";

export type Approval = {
  requestId: string | number;
  method: string;
  params: Record<string, YpWorkflowJson>;
};

export type ApprovalDecision = {
  approval: Approval;
  response:
    | { result: { decision: "accept" } }
    | { result: { answers: Record<string, { answers: string[] }> } }
    | { error: { code: -32000; message: string } };
};

function record(value: YpWorkflowJson): Record<string, YpWorkflowJson> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

@customElement("yp-live-workflow-approval")
export class YpLiveWorkflowApproval extends WorkflowElement {
  @property({ attribute: false }) approval?: Approval;
  @property() assistantName = "Workflow Assistant";
  @property({ type: Boolean }) disabled = true;

  static override styles = [controlStyles, css`
    :host {
      border: 1px solid #b68929;
      border-radius: 8px;
      padding: 12px;
      margin: 10px 0;
    }
  `];

  private decide(approval: Approval, response: ApprovalDecision["response"]) {
    if (this.disabled || this.approval !== approval || !this.isConnected) return;
    this.dispatchEvent(new CustomEvent<ApprovalDecision>("workflow-decision", {
      detail: { approval, response },
    }));
  }

  private questions(approval: Approval, questions: Record<string, YpWorkflowJson>[]) {
    const submit = (event: SubmitEvent) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      if (!form.reportValidity()) return;
      const fields = new FormData(form);
      const answers = Object.fromEntries(questions.map((question, index) => [
        String(question.id), { answers: [String(fields.get(`answer-${index}`) ?? "")] },
      ]));
      this.decide(approval, { result: { answers } });
    };
    return html`<form @submit=${submit}>
      <strong>${this.label("needsInput", { name: this.assistantName })}</strong>
      ${questions.map((question, index) => html`<label>
        ${String(question.question ?? question.header ?? "")}
        <input name=${`answer-${index}`} required list=${`choices-${index}`} ?disabled=${this.disabled} />
        <datalist id=${`choices-${index}`}>
          ${(Array.isArray(question.options) ? question.options : []).map(
            (option) => html`<option value=${String(record(option).label ?? "")}>
              ${String(record(option).description ?? "")}
            </option>`,
          )}
        </datalist>
      </label>`)}
      <button ?disabled=${this.disabled}>${this.label("sendAnswers")}</button>
    </form>`;
  }

  override render() {
    const approval = this.approval;
    if (!approval) return nothing;
    // Never carry input over from an earlier request when a queue item is removed.
    if (approval.method === "item/tool/requestUserInput" && Array.isArray(approval.params.questions)) {
      return keyed(approval, this.questions(approval, approval.params.questions.map(record)));
    }
    return html`<strong>${this.label("requestsApproval", { name: this.assistantName })}</strong>
      <pre>${JSON.stringify(approval.params, null, 2)}</pre>
      <div class="toolbar">
        <button ?disabled=${this.disabled}
          @click=${() => this.decide(approval, { result: { decision: "accept" } })}>
          ${this.label("approve")}
        </button>
        <button ?disabled=${this.disabled}
          @click=${() => this.decide(approval, {
            error: { code: -32000, message: "Declined by the operator" },
          })}>
          ${this.label("decline")}
        </button>
      </div>`;
  }
}
