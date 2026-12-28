/// <reference path="./skillsFirst.d.ts" />
/** Shared Live Workflows API types. Currency is integer millionths of one USD. */
interface YpPostRevision {
  id: number;
  post_id: number;
  user_id: number;
  name: string;
  description: string;
}
type YpWorkflowJson =
  | null
  | boolean
  | number
  | string
  | YpWorkflowJson[]
  | { [key: string]: YpWorkflowJson };
/** Frozen provider units and price; never inferred from a team's shared balance. */
interface YpWorkflowCreditUsage {
  provider: "firecrawl";
  bindingId: string;
  operation: "search" | "scrape";
  maximumCredits: number;
  creditMicros: number;
  actualCredits?: number;
}
interface YpWorkflowUsage {
  id: string;
  runId: string;
  nodeId: string;
  description: string;
  status: "reserved" | "settled" | "unknown";
  maximumMicros: number;
  actualMicros?: number;
  creditUsage?: YpWorkflowCreditUsage;
  evidenceGap?: "followup_search_timeout" | "supplemental_document_timeout" | "supplemental_document_bad_gateway" | "supplemental_document_http_500";
  /** Separately metered replacement for an explicitly authorized search or model call. */
  replacementRequestId?: string;
  replacesRequestId?: string;
}
interface YpWorkflowFirecrawlBalance {
  remainingCredits: number;
  planCredits: number;
  billingPeriodStart: string | null;
  billingPeriodEnd: string | null;
  checkedAt: string;
}
type YpWorkflowStatus =
  | "draft"
  | "trial"
  | "awaiting_approval"
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";
type YpWorkflowReasoningEffort = "low" | "medium" | "high" | "xhigh" | "max";
type YpWorkflowCodexReasoningEffort =
  | YpWorkflowReasoningEffort
  | "none"
  | "minimal";
interface YpWorkflowAssistantSettings {
  model: string;
  reasoningEffort: YpWorkflowCodexReasoningEffort;
  serviceTier: "regular" | "fast";
}
interface YpWorkflowCodexModel {
  id: string;
  model?: string;
  displayName?: string;
  defaultReasoningEffort?: YpWorkflowCodexReasoningEffort;
  supportedReasoningEfforts?: {
    reasoningEffort: YpWorkflowCodexReasoningEffort;
    description: string;
  }[];
}
interface YpWorkflowNode {
  id: string;
  kind: "agent" | "connector" | "artifact";
  label: string;
  description?: string;
  entrypoint?: string;
  enabled: boolean;
  /** Maximum spend plus reservations for one parent record at this agent. */
  recordBudgetMicros?: number;
  models: Record<string, string>;
  reasoningEffort?: YpWorkflowReasoningEffort;
  configuration: Record<string, YpWorkflowJson>;
  position: { x: number; y: number };
  budgetMicros?: number;
}
interface YpWorkflowGraph {
  nodes: YpWorkflowNode[];
  edges: { id: string; source: string; target: string; label?: string }[];
}
interface YpWorkflowConfiguration {
  packageId: string;
  hostId: string;
  codexModel: string;
  codexReasoningEffort: YpWorkflowCodexReasoningEffort;
  /** Older saved workspaces default to the standard tier. */
  codexServiceTier?: YpWorkflowAssistantSettings["serviceTier"];
  operatorIds: number[];
  budgetMicros: number;
  trialBudgetMicros: number;
  quotaBytes: number;
  concurrency: number;
}
interface YpWorkflowModelDefaults {
  codexModel: string;
  processingModel: string;
  codexReasoningEffort: YpWorkflowReasoningEffort;
  processingReasoningEffort: YpWorkflowReasoningEffort;
}
interface YpWorkflowState {
  id: string;
  groupId: number;
  config: YpWorkflowConfiguration;
  revision: number;
  graph: YpWorkflowGraph;
  operator: { userId: number; generation: number } | null;
  sessionId: string | null;
  activeRunId: string | null;
  spentMicros: number;
  reservedMicros: number;
  trialSpentMicros: number;
  trialReservedMicros: number;
  storedBytes: number;
  uploadReservedBytes: number;
  nextEvent: number;
}
interface YpWorkflowEvent {
  seq: number;
  key: string;
  type: string;
  at: string;
  data: Record<string, YpWorkflowJson>;
}
interface YpWorkflowAsset {
  /** Set by the server for VM artifacts. Older files may only have a run-prefixed name. */
  artifactRunId?: string;
  /** Internal, durable stage snapshot chunk; never an uploaded input or final result. */
  stagePart?: { runId: string; nodeId: string; part: number; parts: number };
  id: string;
  name: string;
  version: number;
  checksum: string;
  bytes: number;
  contentType: string;
  source: "upload" | "connector" | "artifact";
  createdAt: string;
  resultSet?: {
    runId: string;
    nodeId: string;
    part: number;
    count: number;
  };
}
interface YpWorkflowResultPage {
  rows: {
    key: string;
    value: Record<string, YpWorkflowJson>;
    comparison?: Record<string, YpWorkflowJson>;
  }[];
  total: number;
  offset: number;
  limit: number;
  available: boolean;
  comparisonAvailable: boolean;
}
interface YpWorkflowSample {
  recordIds: string[];
  populationCount: number;
  populationLengthRange: number[];
  sampleLengthRange: number[];
}
interface YpWorkflowEstimate {
  fingerprint: string;
  trialRunId: string;
  sampleCount: number;
  populationCount: number;
  expectedMicros: number;
  upperMicros: number;
  notes: string[];
  evidence?: {
    coverage: number;
    attributedCostFraction: number;
    minRecordMicros: number;
    maxRecordMicros: number;
    standardDeviationMicros: number;
    recommendedSampleCount: number;
    needsMoreEvidence: boolean;
  };
  agents?: {
    nodeId: string;
    sampleMicros: number;
    expectedMicros: number;
    upperMicros: number;
  }[];
}
interface YpWorkflowNodeCost {
  spentMicros: number;
  reservedMicros: number;
  requests: number;
}
interface YpWorkflowAgentMessage {
  nodeId: string;
  message: string;
  at: string;
}
interface YpWorkflowRun {
  id: string;
  mode: "trial" | "bulk";
  status: YpWorkflowStatus;
  /** While paused, true means a stop is unconfirmed, false records a VM
   * acknowledgement or exit. An automatic spending pause has no value yet. */
  pauseUnconfirmed?: boolean;
  ownerId: number;
  revision: number;
  sourceHash: string;
  fingerprint: string;
  graph: YpWorkflowGraph;
  nodeIds: string[];
  nodeFingerprints?: Record<string, string>;
  stageOutputs?: Record<string, YpWorkflowStageOutput>;
  reuse?: {
    runId: string;
    fromNodeId: string;
    nodeIds: string[];
    historicalMicros: number;
  };
  recordNodeCosts?: Record<string, YpWorkflowNodeCost>;
  /** Frozen catalog entries for models selected by this run's processing agents. */
  modelCatalog?: YpWorkflowModel[];
  assetIds: string[];
  targetNodeId?: string;
  nodeCosts?: Record<string, YpWorkflowNodeCost>;
  nodeBudgets?: Record<string, number>;
  nodeRecordBudgets?: Record<string, number>;
  inputCount: number;
  concurrency?: number;
  runtimeImage?: string;
  executionId?: string;
  /** Identifies the current launch attempt until the VM registers its execution. */
  preparationId?: string;
  /** Initial preparation stopped before the VM confirmed a complete checkpoint. */
  preparationInterrupted?: boolean;
  /** After a replacement launch, untagged recovery also needs a confirmed host restart or shutdown. */
  requiresRecoveryExecutionId?: boolean;
  /** Null while awaiting a launch decision. A declined start can
   * still run on a legacy host, so retain its ID until a confirmed stop. */
  pendingResumeExecutionId?: string | null;
  /** The previous execution succeeded while its replacement could still launch. */
  completionPendingStop?: boolean;
  budgetMicros: number;
  spentMicros: number;
  reservedMicros: number;
  /** Portion of reservedMicros retained for optional retrievals with an unresolved provider charge. */
  followupTimeoutReservedMicros?: number;
  /** Original search holds retained after a replacement has been authorized. */
  replacedSearchReservedMicros?: number;
  /** Original model holds retained after a specific replacement has been authorized. */
  replacedModelReservedMicros?: number;
  nodeStates: Record<
    string,
    {
      status: YpWorkflowStatus;
      processed: number;
      total: number;
      failedRecords?: number;
      outputCount?: number;
      message?: string;
      updatedAt?: string;
    }
  >;
  /** The 50 most recent agent messages, in delivery order. */
  agentMessages?: YpWorkflowAgentMessage[];
  childStates?: Record<
    string,
    { nodeId: string; label: string; processed: number; total: number }
  >;
  edgeStates?: Record<string, { records: number; at: string }>;
  estimate?: YpWorkflowEstimate;
  sample?: YpWorkflowSample;
  recordCosts?: Record<string, number>;
  forecast?: {
    remainingMicros: number;
    totalMicros: number;
    exceedsAllowance: boolean;
    basis: string;
  };
  createdAt: string;
  approvedAt?: string;
  completedAt?: string;
  error?: string;
}
interface YpWorkflowStageOutput {
  spentMicros?: number;
  checksum: string;
  assets: YpWorkflowAsset[];
  originRunId: string;
  sourceHash: string;
  fingerprint: string;
}
interface YpWorkflowModel {
  id: string;
  apiModel?: string;
  label: string;
  provider: "openai" | "anthropic" | "google";
  reasoning?: boolean;
  reasoningEffort?: YpWorkflowReasoningEffort;
  inferenceType?: "priority" | "flex";
  standardPrices?: Pick<
    YpWorkflowModel,
    | "inputMicrosPerMillion"
    | "outputMicrosPerMillion"
    | "cachedInputMicrosPerMillion"
    | "cacheWriteInputMicrosPerMillion"
  >;
  inputMicrosPerMillion: number;
  outputMicrosPerMillion: number;
  cachedInputMicrosPerMillion?: number;
  cacheWriteInputMicrosPerMillion?: number;
  maxOutputTokens: number;
  contextTokens: number;
  priceVersion: string;
}
interface YpWorkflowConnector {
  id: string;
  label: string;
  kind:
    | "your-priorities"
    | "google-sheets"
    | "google-docs"
    | "google-drive"
    | "firecrawl";
  resourceId: string;
  writeEnabled: boolean;
  settings: Record<string, YpWorkflowJson>;
}
interface YpWorkflowSnapshot {
  /** Workspace preview before the first run. Runs use their immutable sources. */
  packageView?: YpPackageView;
  packageViewsBySource?: Record<string, YpPackageView>;
  workspace: YpWorkflowState;
  assistantName?: string;
  assets: YpWorkflowAsset[];
  runs: YpWorkflowRun[];
  connectors: YpWorkflowConnector[];
  connectionProposals?: YpWorkflowConnectionProposal[];
  models: YpWorkflowModel[];
  hosts: { id: string; name: string; connected: boolean }[];
  permissions: { userId: number; admin: boolean; operate: boolean };
  chatgptConnected: boolean;
  codexAuthMode: "chatgpt" | "api-key" | null;
  modelRoles?: string[];
  assistantSession?: {
    active: boolean;
    /** Available once the assistant acknowledges the active turn. */
    turnId?: string;
    /** Settings requested when the current/last turn started, not next-turn defaults. */
    turnSettings?: YpWorkflowAssistantSettings;
  };
}
interface YpWorkflowRevision {
  hash: string;
  at: string;
  version: string;
  agents: number;
}
interface YpWorkflowConnectionProposal {
  id: string;
  binding: YpWorkflowConnector;
  purpose: string;
  baseBindingHash: string | null;
  proposedBy: number;
  createdAt: string;
  status: "pending" | "approved" | "rejected";
  decidedBy?: number;
  decidedAt?: string;
}

interface YpPackageViewField {
  key: string;
  path: string;
  label: string;
  nonempty?: boolean;
  itemFields?: string[];
  fallbackPath?: string;
  rankedItem?: { field: string; order: string[]; whenAny: { field: string; equals: string | boolean }[] };
  requires?: string;
  excludeValues?: { path: string; values: string[] };
}
interface YpPackageView {
  component: string;
  label: string;
  version: number;
  compatibleVersions: string[];
  stages: string[];
  recordType: string;
  identity: string;
  fields: YpPackageViewField[];
  filters: string[];
  sorts: string[];
  children: { recordType: string; path: string; label: string; fields: YpPackageViewField[] }[];
}
type YpViewValue = string | boolean | number | null;
interface YpViewRecord {
  recordId: string;
  recordType: string;
  parentRecordId: string | null;
  identity: string;
  data: Record<string, YpViewValue>;
}
interface YpRecordPage {
  stageStamp: string;
  view: YpPackageView;
  stage: string | null;
  rows: YpViewRecord[];
  total: number;
  facets: { field: string; value: YpViewValue; count: number }[];
}
