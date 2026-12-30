import { LitElement, css } from "lit";

// The workflow can also be embedded outside the app shell, before i18next starts.
const english = {
  "setup": "Live workflow setup",
  "needsAdmin": "A group administrator needs to set up this workflow.",
  "loading": "Loading live workflow…",
  "retry": "Retry",
  "loadFailed": "Cannot load workflow",
  "failed": "Workflow operation failed",
  "offline": "Live connection interrupted. Reconnecting…",
  "needsInput": "{{name}} needs your input",
  "sendAnswers": "Send answers",
  "requestsApproval": "{{name}} requests approval",
  "approve": "Approve",
  "decline": "Decline",
  "cancelLogin": "Cancel login",
  "interrupt": "Interrupt",
  "restart": "Restart {{name}} session",
  "takeControl": "Take operator control",
  "takeOver": "Take control and stop the current {{name}} session",
  "workflowCap": "Workflow cap",
  "selectedCap": "Selected run cap",
  "spent": "{{amount}} spent",
  "reserved": "{{amount}} reserved",
  "forecastExceeded": "The current forecast exceeds this run’s approved allowance.",
  "trialRecords": "Trial records",
  "scope": "Experiment scope",
  "whole": "Whole workflow",
  "through": "Through {{agent}} (including dependencies)",
  "reuse": "Reuse completed analysis",
  "reuseHelp": "Keep the same inputs and records. Reuse requires matching code, dependencies and models before the restart point. Reused work incurs no new charge. Full runs require a new complete trial and spending approval. Trials use the same sample.",
  "completedRun": "Completed run",
  "startFresh": "Start fresh",
  "restartAgent": "Restart from agent",
  "selectAgent": "Select agent",
  "trial": "Run {{size}}-record trial",
  "estimate": "Estimate full run",
  "files": "Selected input files · {{size}}",
  "bulk": "Approve bulk processing",
  "records": "Records · {{size}}",
  "expected": "Expected",
  "upper": "Upper projection",
  "agent": "Agent",
  "sampleCost": "Sample cost",
  "coverage": "Sample coverage",
  "range": "Cost range per parent",
  "attributed": "Cost attributed to records",
  "maxSpend": "Maximum approved spend (USD)",
  "start": "Approve and start this revision",
  "close": "Close",
  "pause": "Pause",
  "cancel": "Cancel run",
  "totalCap": "Approved total run cap (USD)",
  "agentCap": "{{name}} total cap (USD, optional)",
  "parentCap": "{{name}} cap per parent (USD, optional)",
  "applies": "Run cap applies",
  "resume": "Approve allowance and resume",
  "invalidCap": "Enter a valid spending limit in USD.",
  "missingEstimate": "This run has no cost estimate. Request a new estimate before approving.",
  "trialAllowance": "Trial allowance",
  "infrastructure": "Infrastructure charges are separate.",
  "confirmCancel": "Confirm cancellation",
  "keepRun": "Keep run",
  "cancelNotice": "Cancel this run? Completed work may still incur charges.",
  "reused": "Reused {{nodes}} from run {{id}}. Previous cost was {{amount}}. New usage is recorded separately.",
  "draft": "Draft",
  "bulkMode": "Full run",
  "trialMode": "Trial",
  "awaiting_approval": "Awaiting approval",
  "queued": "Queued",
  "running": "Running",
  "paused": "Paused",
  "completed": "Completed",
  "runFailed": "Failed",
  "cancelled": "Cancelled",
  "download": "Download {{name}}",
  "accountCost": "Your OpenAI API account pays for assistant usage. Processing agents use the provider credentials configured for this workflow."
};

export abstract class WorkflowElement extends LitElement {
  private readonly languageChanged = () => this.requestUpdate();

  override connectedCallback() {
    super.connectedCallback();
    document.addEventListener("yp-language-loaded", this.languageChanged);
  }

  override disconnectedCallback() {
    document.removeEventListener("yp-language-loaded", this.languageChanged);
    super.disconnectedCallback();
  }

  protected label(key: keyof typeof english, values: Record<string, string | number> = {}) {
    const i18n = window.appGlobals?.i18nTranslation;
    const fallback = english[key];
    if (i18n) {
      // These are text bindings. Lit escapes their contents when rendering.
      const value = i18n.t(`liveWorkflow.${key}`, {
        defaultValue: fallback,
        interpolation: { escapeValue: false },
        ...values,
      });
      if (typeof value === "string" && value !== `liveWorkflow.${key}`) return value;
    }
    return fallback.replace(/{{(\w+)}}/g, (_, token: string) => String(values[token] ?? ""));
  }
}

export const controlStyles = css`
    :host {
      display: block;
      overflow-wrap: anywhere;
      min-width: 0;
    }
    .muted {
      opacity: 0.7;
      font-size: 13px;
    }
    .toolbar,
    .tabs,
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    button,
    input,
    select,
    textarea {
      font: inherit;
      border: 1px solid var(--md-sys-color-outline, #aaa);
      border-radius: 8px;
      padding: 9px;
      background: transparent;
      color: inherit;
      box-sizing: border-box;
    }
    button {
      max-width: 100%;
      overflow-wrap: anywhere;
      cursor: pointer;
      transition:
        background 120ms,
        border-color 120ms,
        box-shadow 120ms;
    }
    button:hover:not(:disabled) {
      border-color: var(--md-sys-color-primary, #7663a8);
      box-shadow: 0 2px 6px #46345c12;
    }
    button:focus-visible {
      outline: 2px solid var(--md-sys-color-primary, #7663a8);
      outline-offset: 3px;
    }
    button:disabled {
      cursor: default;
      opacity: 0.5;
    }
    button.primary {
      background: linear-gradient(
        135deg,
        var(--md-sys-color-primary, #7663a8),
        color-mix(in srgb, var(--md-sys-color-primary, #7663a8) 80%, #292039)
      );
      color: var(--md-sys-color-on-primary, #fff);
      border-color: transparent;
      padding-inline: 20px;
      font-weight: 600;
      box-shadow: 0 3px 8px #65558f22;
    }
    textarea {
      width: 100%;
      resize: vertical;
      min-height: 84px;
    }
    .error {
      padding: 12px;
      border-radius: 8px;
      background: var(--md-sys-color-error-container, #ffe3e3);
      color: var(--md-sys-color-on-error-container, #811);
    }
    label {
      display: grid;
      gap: 6px;
      margin: 10px 0;
    }
    label.inline {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .table-scroll {
      max-width: 100%;
      overflow-x: auto;
    }
    input,
    select {
      min-width: 0;
      max-width: 100%;
    }
    label {
      min-width: 0;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      font-size: 13px;
    }
    th,
    td {
      text-align: start;
      padding: 10px 6px;
      border-bottom: 1px solid var(--md-sys-color-outline-variant, #ddd);
      vertical-align: top;
    }
    td {
      overflow-wrap: anywhere;
    }
    details {
      margin: 12px 0;
    }
    pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font-size: 12px;
    }
    form {
      margin: 0;
    }
    button:focus-visible, input:focus-visible, select:focus-visible {
      outline-offset: 2px;
    }
`;
