/** Reasoning and visible output share the token allowance; all tokens are reserved before dispatch. */
export const workflowModelOutputTokens = 65536;
export const workflowProviderTimeoutMs = 720_000;
// Leave time for the provider outcome and its ledger settlement to reach the runner.
export const workflowGatewayTimeoutMs = workflowProviderTimeoutMs + 60_000;
export const workflowSocketTimeoutMs = workflowGatewayTimeoutMs + 60_000;

// One Codex trial spans two package checks, input parsing and the VM launch.
// Leave additional time for reading connector snapshots and saving the draft.
export const workflowCommandTimeoutMs = 120_000;
export const workflowInputTimeoutMs = 300_000;
export const workflowPreparationTimeoutMs = 15 * 60_000;
export const workflowTrialGatewayTimeoutMs =
  2 * workflowCommandTimeoutMs + workflowInputTimeoutMs + workflowPreparationTimeoutMs + 5 * 60_000;
export const workflowTrialSocketTimeoutMs = workflowTrialGatewayTimeoutMs + 60_000;
