import { randomUUID } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { VmBrokerRegistry } from "./services/vmBrokerRegistry.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "./services/errors.js";
import type { WorkflowStore, WorkflowTransaction } from "./store.js";
import { HostDirectory, SecretBox } from "./secrets.js";
import {
  assistantSettingsUpdateSchema,
  configSchema,
  configurationUpdateSchema,
  fingerprint,
  graphSchema,
  money,
} from "./schemas.js";
import {
  loadPackage,
  resolveFrozenPackageView,
  validatePackage,
  type PackageSnapshot,
  selectedAgents,
  withDefaultAgentModel,
} from "./packages.js";
import { assistantSettings, workflowModelDefaults } from "./modelDefaults.js";
import { reconnectEnabledTemplateAgents } from "./graph.js";
import { apiKeyMaterialSchema, type ApiKeyMaterial } from "./apiKeyAuth.js";
import { executionManifest, manifestSchema } from "./runner/packageContract.js";
import {
  workflowCommandTimeoutMs,
  workflowInputTimeoutMs,
  workflowPreparationTimeoutMs,
} from "./runner/modelLimits.js";
import { codexAuthMaterialFingerprintSha256 } from "./vm/codex/codexAuthMaterial.js";
import {
  estimateFromTrial,
  hasBlockingReservations,
  estimateRemainingStages,
  remainingForecast,
  requireRun,
} from "./budget.js";
import type { ModelGateway } from "./modelGateway.js";
import type { ConnectorService } from "./connectors.js";
import { proposeConnection } from "./connectionSetup.js";
import { planReuse, stageFingerprints } from "./reuse.js";
import {
  type VmCommand,
  type CodexAuthMaterial,
  type VmSessionEventPayload,
  type VmCodexAuthMaterialUpdatedPayload,
  codexSessionEventWillRetry,
  VmCodexAuthLoginStartedResponseEnvelopeSchema,
  VmCodexAuthLoginCompletedResponseEnvelopeSchema,
  VmSessionStartedResponseEnvelopeSchema,
} from "./contracts/index.js";

export interface WorkflowActor {
  userId: number;
  admin: boolean;
}
interface Account {
  id: string;
  userId: number;
  hostId: string;
  rootPath: string;
  loginId?: string;
  sealed?: string;
  authMode?: "chatgpt" | "api-key";
  fingerprint?: string;
  operation?: { id: string; at: number };
}
interface Session {
  id: string;
  ownerId: number;
  threadId?: string;
  turnId?: string;
  active: boolean;
  /** The logical turn still owns the session, but has no steerable worker. */
  retryPending?: boolean;
  /** Another worker can occupy the primary thread while turnId targets the retry source. */
  blockingTurnId?: string;
  /** Cancelled retry sources can still send events after the interrupt acknowledgement. */
  retiredTurnIds?: string[];
  status: "starting" | "ready" | "closed" | "error";
  streamId?: string;
  sourceSeq?: number;
  startedAt?: number;
  turnSettings?: YpWorkflowAssistantSettings;
}
interface RunControl {
  id: string;
  at: number;
  operation?: "pause" | "resume" | "cancel";
  /** A cancellation on a legacy host uses the VM's serialized pause. */
  verifyWithPause?: boolean;
  rebuilding?: boolean;
  timeoutMs?: number;
  stoppedExecutionId?: string;
  /** The VM acknowledged dispatch before delivering run.started. */
  awaitingStart?: boolean;
  /** Dispatch failed. Keep the attempt deadline for cleanup, without holding the control lock. */
  awaitingRecovery?: boolean;
}
function controlExpired(control: RunControl) {
  // A recorded resume deadline includes any rebuild. Retain the five-minute
  // minimum for stops and the fallback for controls predating explicit timeouts.
  const timeout = control.timeoutMs ??
    (control.rebuilding ? workflowPreparationTimeoutMs : 300_000);
  return Date.now() - control.at >=
    (control.operation === "resume" ? timeout : Math.max(300_000, timeout));
}
function confirmedStoppedRun(run: YpWorkflowRun) {
  return run.status === "paused" && run.pauseUnconfirmed === false &&
    run.pendingResumeExecutionId === undefined;
}
// Historical seeds can predate the optional view contract.
const snapshotMetadata = manifestSchema
  .pick({ name: true, assistantName: true, modelRoles: true })
  .strip();
// Older VM agents acknowledge the control command without a launch decision.
const resumeResponse = z.object({
  data: z.object({
    accepted: z.boolean().optional(),
    runId: z.string().optional(),
    operation: z.string().optional(),
    pauseConfirmed: z.boolean().optional(),
  }).optional(),
});
const cancelledRetry = z.object({
  data: z.object({
    codexTurnId: z.string().min(1).nullable(),
    result: z.object({
      interruptedRetry: z.literal(true),
      interruptedTurnId: z.string().min(1).nullish(),
      vmEventStreamId: z.string().min(1),
      vmEventSeqBoundary: z.number().int().nonnegative(),
    }),
  }),
});
const pendingRetryTarget = z.object({
  turnId: z.string().min(1).optional(),
  params: z.object({
    threadId: z.string().optional(),
    delivery: z.string().optional(),
  }).optional(),
});
const confirmedPause = z.object({
  data: z.object({
    runId: z.string().uuid(),
    operation: z.literal("pause"),
    pauseConfirmed: z.literal(true),
  }),
});
const confirmedCancellation = z.object({
  data: z.object({
    runId: z.string().uuid(),
    operation: z.literal("cancel"),
    cancelConfirmed: z.literal(true),
  }),
});
const recoveryMessage =
  "The VM restarted or shut down. Reconcile any outstanding requests, then resume from checkpoints.";
const resumeStopPending =
  "The VM did not confirm resume before the deadline. Spending is paused. Retry pause to confirm processing has stopped.";
const preparationStopPending =
  "Preparation was interrupted. Retry pause to confirm it has stopped.";
const preparationStopped =
  "The VM could not finish preparation. Resume to rebuild the approved inputs.";
const failureStopPending =
  "Processing failed. Retry pause to confirm the container has stopped.";

export class WorkflowService {
  readonly workspaceGroups = new Map<string, number>();
  constructor(
    readonly store: WorkflowStore,
    readonly broker: VmBrokerRegistry,
    readonly hosts: HostDirectory,
    readonly secrets: SecretBox,
    readonly models: ModelGateway,
    readonly connectors: ConnectorService,
  ) {}
  async initialize() {
    for (const groupId of await this.store.groups()) {
      await this.store.transact(groupId, async (tx) => {
        this.workspaceGroups.set(tx.state.id, groupId);
        await this.recoverPendingResume(tx);
      });
      await this.models.budget.recover(groupId);
    }
  }
  async recoverRunControl(groupId: number) {
    await this.store.transact(groupId, (tx) => this.recoverPendingResume(tx));
  }
  async isCurrentRunCommand(
    groupId: number,
    runId: string,
    operation: "prepare" | "resume" | "pause" | "cancel",
    attemptId: string,
  ) {
    return this.store.transact(groupId, async (tx) => {
      if (tx.state.activeRunId !== runId) return false;
      const run = await requireRun(tx, runId);
      // Only the initial launch has no control lease. A rebuild must still
      // own both the resume command and the checkpoint preparation.
      if (operation === "prepare" && run.status === "queued")
        return run.preparationId === attemptId;
      const control = await tx.get<RunControl>("run-control", runId);
      if (!control || control.id !== attemptId || control.awaitingRecovery || controlExpired(control))
        return false;
      if (operation === "pause" || operation === "cancel") {
        const stop = control.verifyWithPause ? "pause" : control.operation;
        return operation === stop && (run.status === "paused" || run.status === "cancelled");
      }
      return run.status === "running" && control.operation === "resume" &&
        operation === (control.rebuilding ? "prepare" : "resume") &&
        run.preparationId === attemptId && run.pendingResumeExecutionId === null;
    });
  }
  private async recoverPendingResume(
    tx: WorkflowTransaction,
    reportedRun?: YpWorkflowRun,
    stoppedExecutionId?: string,
  ) {
    const id = tx.state.activeRunId;
    if (!id) return;
    const control = await tx.get<RunControl>("run-control", id);
    if (!control || (control.operation && control.operation !== "resume")) return;
    const run = reportedRun ?? await tx.get<YpWorkflowRun>("run", id);
    if (
      !run || run.id !== id ||
      (run.status !== "running" && run.status !== "paused")
    ) return;
    // The oldest controls stored only {id, at}. A resume was the only
    // operation that committed "running". Migrate both markers together so
    // the next sweep can still recognize this attempt after its lease expires.
    if (!control.operation && run.status === "running" && run.pendingResumeExecutionId === undefined) {
      run.pendingResumeExecutionId = null;
      await tx.put("run", id, run);
    }
    if (run.pendingResumeExecutionId !== null) {
      // The previous API may have persisted the stop but never received the
      // broker reply. A confirmed stop also rules out a pending replacement.
      if (control.awaitingRecovery || (control.operation === "resume" && confirmedStoppedRun(run)))
        await tx.remove("run-control", id);
      return;
    }
    // A cleanup of the successful execution says nothing about a replacement
    // that has yet to identify itself, even after the dispatch deadline.
    if (run.completionPendingStop) return;
    if (!control.operation) {
      if (!control.rebuilding && run.status !== "running") return;
      control.operation = "resume";
      await tx.put("run-control", id, control);
    }

    // A different API process may still be dispatching this resume. Keep a
    // matching cleanup receipt with this attempt only, until its deadline.
    const matched = stoppedExecutionId && stoppedExecutionId === run.executionId;
    if (!controlExpired(control)) {
      if (matched) await tx.put("run-control", id, { ...control, stoppedExecutionId });
      return;
    }

    const executionId = run.executionId;
    if (executionId && (matched || control.stoppedExecutionId === executionId)) {
      delete run.pendingResumeExecutionId;
      delete run.preparationId;
      await tx.remove("run-control", id);
      run.pauseUnconfirmed = false;
      run.error = recoveryMessage;
      await tx.emit("run.recovered", { runId: id, executionId, pauseUnconfirmed: false });
    } else {
      // Retain the previous execution ID for a late launch or cleanup
      // receipt. The expired control does not block an operator retry.
      if (run.status === "paused") return;
      run.pauseUnconfirmed = true;
      run.error = resumeStopPending;
      await tx.emit("run.resume.expired", { runId: id });
    }
    run.status = "paused";
    await tx.put("run", id, run);
  }
  async hostRestarted(hostId: string) {
    for (const groupId of await this.store.groups())
      await this.store.transact(groupId, async (tx) => {
        if (tx.state.config.hostId !== hostId) return;
        if (tx.state.sessionId) {
          const session = await tx.get<Session>("session", tx.state.sessionId);
          if (session) {
            session.status = "closed";
            session.active = false;
            await tx.put("session", session.id, session);
          }
          tx.state.sessionId = null;
        }
        await tx.remove("lease", "transition");
        await this.observeLegacyRecovery(tx, "host");
        for (const account of await tx.list<Account>("account")) {
          if (account.loginId || account.operation) {
            delete account.loginId;
            delete account.operation;
            await tx.put("account", String(account.userId), account);
          }
        }
        await tx.emit("host.restarted", {});
      });
  }
  async hostOffline(hostId: string) {
    // Shutdown sends its final heartbeat after disconnecting the broker.
    // An old heartbeat cannot attest to a newly connected VM.
    for (const groupId of await this.store.groups())
      await this.store.transact(groupId, async (tx) => {
        if (tx.state.config.hostId !== hostId || this.broker.isConnected(hostId)) return;
        await this.observeLegacyRecovery(tx, "host");
      });
  }
  private async observeLegacyRecovery(
    tx: WorkflowTransaction,
    signal: "host" | "notice",
    reportedRun?: YpWorkflowRun,
  ) {
    const id = tx.state.activeRunId;
    if (!id) return;
    const run = reportedRun ?? await tx.get<YpWorkflowRun>("run", id);
    if (
      !run || run.id !== id || run.status !== "running" ||
      !run.requiresRecoveryExecutionId || !run.executionId ||
      run.pendingResumeExecutionId !== undefined
    )
      return;
    // Registration precedes restart cleanup, but shutdown can deliver the
    // untagged notice first. Persist the first signal across API restarts.
    const previous = await tx.get<{
      runId: string;
      executionId: string;
      signal: "host" | "notice";
    }>("workspace", "legacy-recovery");
    if (
      previous?.runId !== id ||
      previous.executionId !== run.executionId ||
      previous.signal === signal
    ) {
      await tx.put("workspace", "legacy-recovery", {
        runId: id, executionId: run.executionId, signal,
      });
      return;
    }
    // Neither signal certifies Docker cleanup. Leave the stop action available.
    await tx.remove("workspace", "legacy-recovery");
    run.status = "paused";
    run.error = recoveryMessage;
    await tx.put("run", id, run);
    await tx.emit("run.recovered", { runId: id, executionId: run.executionId, legacy: true });
  }
  requireOperator(tx: WorkflowTransaction, actor: WorkflowActor) {
    if (
      (!actor.admin && !tx.state.config.operatorIds.includes(actor.userId)) ||
      tx.state.operator?.userId !== actor.userId
    )
      throw new ForbiddenError("Take operator control to perform this action");
  }
  root(state: YpWorkflowState) {
    return path.posix.join(
      this.hosts.get(state.config.hostId).rootPath,
      state.id,
    );
  }
  async command(
    hostId: string,
    messageType: VmCommand,
    data: Record<string, unknown>,
    timeoutMs = messageType === "workflow.run"
      ? workflowPreparationTimeoutMs
      : messageType === "workflow.inputs"
        ? workflowInputTimeoutMs
        : workflowCommandTimeoutMs,
  ): Promise<unknown> {
    const commandId = randomUUID();
    if (data.auditContext && typeof data.auditContext === "object")
      data = {
        ...data,
        auditContext: { ...data.auditContext, commandId },
      };
    return this.broker.dispatchCommand({
      vmHostId: hostId,
      messageType,
      commandId,
      data: { ...data, commandId },
      timeoutMs,
    });
  }
  async create(groupId: number, actor: WorkflowActor, configuration: unknown) {
    if (!actor.admin) throw new ForbiddenError();
    const config = configSchema.parse(configuration);
    this.hosts.get(config.hostId);
    const seed = withDefaultAgentModel(
      await loadPackage(config.packageId),
      workflowModelDefaults.processingModel,
    );
    const state: YpWorkflowState = {
      id: randomUUID(),
      groupId,
      config,
      revision: 1,
      graph: seed.graph,
      operator: null,
      sessionId: null,
      activeRunId: null,
      spentMicros: 0,
      reservedMicros: 0,
      trialSpentMicros: 0,
      trialReservedMicros: 0,
      storedBytes: 0,
      uploadReservedBytes: 0,
      nextEvent: 0,
    };
    await this.store.create(state);
    this.workspaceGroups.set(state.id, groupId);
    await this.store.transact(groupId, async (tx) => {
      await tx.put("seed", "initial", seed);
      await tx.emit("workspace.created", { packageId: config.packageId });
    });
    // A failed/offline host is retryable through prepare; the durable workspace remains.
    await this.prepare(groupId);
    return state;
  }
  async prepare(groupId: number) {
    const { state, prepared, seed } = await this.store.transact(
      groupId,
      async (tx) => ({
        state: tx.state,
        prepared: await tx.get("workspace", "prepared"),
        seed: (await tx.get<string>("workspace", "sourceHash"))
          ? await tx.get<PackageSnapshot>(
              "source",
              (await tx.get<string>("workspace", "sourceHash"))!,
            )
          : await tx.get<PackageSnapshot>("seed", "initial"),
      }),
    );
    const rootPath = this.root(state),
      commandId = randomUUID();
    const files =
      !prepared && seed
        ? Object.entries(seed.files).map(([file, content]) => ({
            path: `package/${file}`,
            content,
          }))
        : [];
    await this.command(state.config.hostId, "workspace.prepare", {
      workspaceId: state.id,
      vmHostId: state.config.hostId,
      rootPath,
      auditContext: {
        commandId,
        groupId: String(groupId),
        experimentId: state.id,
        workspaceId: state.id,
        vmHostId: state.config.hostId,
        requestedAt: new Date().toISOString(),
        requestedByType: "system",
      },
      materialization: { agentsMd: seed?.files["AGENTS.md"], files },
    });
    await this.command(state.config.hostId, "workflow.attach", {
      groupId,
      workspaceId: state.id,
      rootPath,
    });
    await this.store.transact(groupId, (tx) =>
      tx.put("workspace", "prepared", true),
    );
  }
  async snapshot(
    groupId: number,
    actor: WorkflowActor,
  ): Promise<YpWorkflowSnapshot> {
    return this.store.transact(groupId, async (tx) => {
      const account = await tx.get<Account>("account", String(actor.userId));
      const codexAuthMode = account?.sealed
        ? (account.authMode ?? "chatgpt")
        : null;
      const session = tx.state.sessionId
        ? await tx.get<Session>("session", tx.state.sessionId)
        : undefined;
      const saved: unknown =
        (await tx.get("workspace", "manifest")) ??
        JSON.parse(
          ((await tx.get<PackageSnapshot>("seed", "initial"))?.files ??
            (await loadPackage(tx.state.config.packageId)).files)["manifest.json"],
        );
      const manifest = snapshotMetadata.parse(saved);
      const runs = await tx.list<YpWorkflowRun>("run");
      const frozen = await tx.sourceManifests([
        ...new Set(runs.map((run) => run.sourceHash)),
      ]);
      // Agent edits often leave the view unchanged across many source hashes.
      const resolved = new Map<string, YpPackageView | undefined>();
      const packageViewsBySource: Record<string, YpPackageView> = {};
      for (const [hash, text] of frozen) {
        if (!resolved.has(text)) {
          resolved.set(
            text,
            await resolveFrozenPackageView(tx.state.config.packageId, text),
          );
        }
        const view = resolved.get(text);
        if (view) packageViewsBySource[hash] = view;
      }
      return {
        workspace: tx.state,
        packageViewsBySource,
        packageView: runs.length
          ? undefined
          : await resolveFrozenPackageView(tx.state.config.packageId, saved),
        assistantName: manifest.assistantName ?? `${manifest.name} Assistant`,
        assets: await tx.list<YpWorkflowAsset>("asset"),
        runs: await Promise.all(
          runs.map(async (run) => {
            // Older runs already saved their catalog separately; never substitute today's defaults.
            const models =
              run.modelCatalog ??
              (await tx.get<YpWorkflowModel[]>("run-models", run.id));
            const selected = new Set(
              run.graph.nodes
                .filter((node) => run.nodeIds.includes(node.id))
                .flatMap((node) => Object.values(node.models)),
            );
            return {
              ...run,
              modelCatalog: models?.filter((model) => selected.has(model.id)),
              forecast: remainingForecast(run),
            };
          }),
        ),
        connectors: (
          await tx.list<{ binding: YpWorkflowConnector }>("connector")
        ).map((c) => c.binding),
        connectionProposals: await tx.list<YpWorkflowConnectionProposal>(
          "connection-proposal",
        ),
        models: this.models.catalog(),
        modelRoles: manifest.modelRoles,
        hosts: this.hosts.hosts.map((h) => ({
          id: h.id,
          name: h.name,
          connected: this.broker.isConnected(h.id),
        })),
        permissions: {
          ...actor,
          operate:
            actor.admin || tx.state.config.operatorIds.includes(actor.userId),
        },
        chatgptConnected: codexAuthMode === "chatgpt",
        codexAuthMode,
        assistantSession: session
          ? {
              active: session.active,
              ...(session.active && !session.retryPending && session.turnId
                ? { turnId: session.turnId }
                : {}),
              turnSettings: session.turnSettings,
            }
          : undefined,
      };
    });
  }
  async proposeConnection(
    groupId: number,
    actor: WorkflowActor,
    value: unknown,
  ) {
    return this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      return proposeConnection(tx, actor.userId, value);
    });
  }
  async connectionProposal(groupId: number, actor: WorkflowActor, id: string) {
    if (!actor.admin) throw new ForbiddenError();
    return this.store.transact(groupId, async (tx) => {
      const proposal = await tx.get<YpWorkflowConnectionProposal>(
        "connection-proposal",
        id,
      );
      if (!proposal || proposal.status !== "pending")
        throw new ConflictError("Connection proposal is no longer pending");
      return proposal;
    });
  }
  async rejectConnection(groupId: number, actor: WorkflowActor, id: string) {
    if (!actor.admin) throw new ForbiddenError();
    await this.store.transact(groupId, async (tx) => {
      const proposal = await tx.get<YpWorkflowConnectionProposal>(
        "connection-proposal",
        id,
      );
      if (!proposal || proposal.status !== "pending")
        throw new ConflictError("Connection proposal is no longer pending");
      proposal.status = "rejected";
      proposal.decidedBy = actor.userId;
      proposal.decidedAt = new Date().toISOString();
      await tx.put("connection-proposal", id, proposal);
      await tx.emit("connection.rejected", { proposalId: id });
    });
  }
  async configure(groupId: number, actor: WorkflowActor, value: unknown) {
    if (!actor.admin) throw new ForbiddenError();
    const { expectedAssistantSettings, ...config } =
      configurationUpdateSchema.parse(value);
    await this.store.transact(groupId, async (tx) => {
      if (
        expectedAssistantSettings &&
        fingerprint(expectedAssistantSettings) !==
          fingerprint(assistantSettings(tx.state.config))
      )
        throw new ConflictError(
          "Assistant settings changed; reload saved settings before saving",
        );
      if (
        config.hostId !== tx.state.config.hostId ||
        config.packageId !== tx.state.config.packageId
      )
        throw new ConflictError(
          "Host and package are pinned to this workspace",
        );
      if (
        config.budgetMicros < tx.state.spentMicros + tx.state.reservedMicros ||
        config.trialBudgetMicros <
          tx.state.trialSpentMicros + tx.state.trialReservedMicros
      )
        throw new ConflictError("Limits cannot be below committed spending");
      if (
        config.quotaBytes <
        tx.state.storedBytes + tx.state.uploadReservedBytes
      )
        throw new ConflictError("Storage quota is below committed storage");
      tx.state.config = config;
      tx.state.revision++;
      await tx.emit("configuration.updated", {
        revision: tx.state.revision,
      });
    });
  }
  async updateAssistantSettings(
    groupId: number,
    actor: WorkflowActor,
    value: unknown,
  ) {
    const { settings, expected } = assistantSettingsUpdateSchema.parse(value);
    return this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      if (await tx.get("lease", "transition"))
        throw new ConflictError("Operator transition in progress");
      if (
        fingerprint(assistantSettings(tx.state.config)) !==
        fingerprint(expected)
      )
        throw new ConflictError(
          "Assistant settings changed; reload before saving",
        );
      tx.state.config.codexModel = settings.model;
      tx.state.config.codexReasoningEffort = settings.reasoningEffort;
      tx.state.config.codexServiceTier = settings.serviceTier;
      // Chat settings do not revise the processing graph or invalidate trial estimates.
      await tx.emit("assistant.settings.updated", {
        userId: actor.userId,
        settings: { ...settings },
      });
      return settings;
    });
  }
  async claim(groupId: number, actor: WorkflowActor, takeover: boolean) {
    const pending = await this.store.transact(groupId, async (tx) => {
      if (!actor.admin && !tx.state.config.operatorIds.includes(actor.userId))
        throw new ForbiddenError();
      const priorTransition = await tx.get<{ createdAt?: number }>(
        "lease",
        "transition",
      );
      if (
        priorTransition &&
        Date.now() - (priorTransition.createdAt ?? Date.now()) < 300_000
      )
        throw new ConflictError(
          "An operator transition is already in progress",
        );
      if (priorTransition) await tx.remove("lease", "transition");
      if (
        tx.state.operator &&
        tx.state.operator.userId !== actor.userId &&
        !takeover
      )
        throw new ConflictError(
          "Another operator has control; use explicit takeover",
        );
      if (tx.state.operator?.userId === actor.userId) return null;
      const session = tx.state.sessionId
        ? await tx.get<Session>("session", tx.state.sessionId)
        : undefined;
      if (
        session?.status === "starting" &&
        Date.now() - (session.startedAt ?? Date.now()) < 300_000
      )
        throw new ConflictError(
          "Wait for Codex to finish starting before taking over",
        );
      const transition = {
        id: randomUUID(),
        sessionId: session?.id,
        hostId: tx.state.config.hostId,
        createdAt: Date.now(),
      };
      await tx.put("lease", "transition", transition);
      return transition;
    });
    if (!pending) return;
    try {
      if (pending.sessionId)
        await this.command(pending.hostId, "session.terminate", {
          sessionId: pending.sessionId,
        });
      await this.store.transact(groupId, async (tx) => {
        if (
          (await tx.get<{ id: string }>("lease", "transition"))?.id !==
          pending.id
        )
          throw new ConflictError("Operator transition changed; retry");
        tx.state.operator = {
          userId: actor.userId,
          generation: (tx.state.operator?.generation ?? 0) + 1,
        };
        if (pending.sessionId) {
          const session = await tx.get<Session>("session", pending.sessionId);
          if (session) {
            session.status = "closed";
            session.active = false;
            await tx.put("session", session.id, session);
          }
        }
        tx.state.sessionId = null;
        await tx.remove("lease", "transition");
        await tx.emit("operator.changed", { userId: actor.userId });
      });
    } catch (error) {
      await this.store.transact(groupId, async (tx) => {
        if (
          (await tx.get<{ id: string }>("lease", "transition"))?.id ===
          pending.id
        )
          await tx.remove("lease", "transition");
      });
      throw error;
    }
  }
  async login(groupId: number, actor: WorkflowActor) {
    const account = await this.store.transact(groupId, async (tx) => {
      if (!actor.admin && !tx.state.config.operatorIds.includes(actor.userId))
        throw new ForbiddenError();
      const previous = await tx.get<Account>("account", String(actor.userId));
      if (
        previous?.loginId ||
        (previous?.operation && Date.now() - previous.operation.at < 300_000)
      )
        throw new ConflictError(
          "Complete or cancel the pending account operation",
        );
      const id = previous?.id ?? randomUUID();
      const next: Account = {
        ...previous,
        id,
        userId: actor.userId,
        hostId: tx.state.config.hostId,
        rootPath: path.posix.join(
          this.hosts.get(tx.state.config.hostId).rootPath,
          `auth-${id}`,
        ),
        operation: { id: randomUUID(), at: Date.now() },
      };
      await tx.put("account", String(actor.userId), next);
      return next;
    });
    try {
      const response = VmCodexAuthLoginStartedResponseEnvelopeSchema.parse(
        await this.command(account.hostId, "codex.auth.login.start", {
          authProfileId: account.id,
          vmHostId: account.hostId,
          rootPath: account.rootPath,
          loginType: "chatgptDeviceCode",
        }),
      );
      await this.store.transact(groupId, async (tx) => {
        const current = await tx.get<Account>("account", String(actor.userId));
        if (current?.operation?.id !== account.operation!.id)
          throw new ConflictError("Account changed during login");
        current.loginId = response.data.loginId;
        delete current.operation;
        await tx.put("account", String(actor.userId), current);
      });
      return {
        verificationUrl: response.data.verificationUrl,
        userCode: response.data.userCode,
      };
    } catch (error) {
      await this.store.transact(groupId, async (tx) => {
        const current = await tx.get<Account>("account", String(actor.userId));
        if (current?.operation?.id === account.operation!.id) {
          delete current.operation;
          await tx.put("account", String(actor.userId), current);
        }
      });
      throw error;
    }
  }
  async completeLogin(groupId: number, actor: WorkflowActor) {
    const operation = { id: randomUUID(), at: Date.now() };
    const { account, session } = await this.store.transact(
      groupId,
      async (tx) => {
        const account = await tx.get<Account>("account", String(actor.userId));
        if (
          !account?.loginId ||
          (account.operation && Date.now() - account.operation.at < 300_000)
        )
          throw new ConflictError(
            "Start ChatGPT login first or wait for the pending account operation",
          );
        const session = tx.state.sessionId
          ? await tx.get<Session>("session", tx.state.sessionId)
          : undefined;
        if (session?.ownerId === actor.userId) {
          if (
            session.status === "starting" ||
            (await tx.get("lease", "transition"))
          )
            throw new ConflictError(
              "Wait for the current session transition before completing login",
            );
          await tx.put("lease", "transition", {
            id: operation.id,
            createdAt: operation.at,
          });
        }
        account.operation = operation;
        await tx.put("account", String(actor.userId), account);
        return { account, session };
      },
    );
    try {
      const response = VmCodexAuthLoginCompletedResponseEnvelopeSchema.parse(
        await this.command(
          account.hostId,
          "codex.auth.login.complete",
          {
            authProfileId: account.id,
            vmHostId: account.hostId,
            rootPath: account.rootPath,
            loginId: account.loginId,
            timeoutMs: 1000,
          },
          10_000,
        ),
      );
      if (session?.ownerId === actor.userId)
        await this.command(account.hostId, "session.terminate", {
          sessionId: session.id,
        });
      await this.store.transact(groupId, async (tx) => {
        const current = await tx.get<Account>("account", String(actor.userId));
        if (current?.operation?.id !== operation.id)
          throw new ConflictError("Account changed during login");
        current.sealed = this.secrets.seal(
          response.data.authMaterial,
          `account:${actor.userId}:${account.id}`,
        );
        current.authMode = "chatgpt";
        current.fingerprint = codexAuthMaterialFingerprintSha256(
          response.data.authMaterial,
        );
        delete current.loginId;
        delete current.operation;
        if (
          session?.ownerId === actor.userId &&
          tx.state.sessionId === session.id
        )
          tx.state.sessionId = null;
        await tx.remove("thread", String(actor.userId));
        await tx.put("account", String(actor.userId), current);
        await tx.emit("account.connected", { userId: actor.userId });
      });
      return { connected: true };
    } finally {
      await this.clearAccountOperation(groupId, actor.userId, operation.id);
    }
  }
  async connectApiKey(groupId: number, actor: WorkflowActor, input: unknown) {
    const material = apiKeyMaterialSchema.parse(input);
    const operation = { id: randomUUID(), at: Date.now() };
    const { account, session } = await this.store.transact(
      groupId,
      async (tx) => {
        if (!actor.admin && !tx.state.config.operatorIds.includes(actor.userId))
          throw new ForbiddenError();
        const previous = await tx.get<Account>("account", String(actor.userId));
        if (
          previous?.loginId ||
          (previous?.operation && Date.now() - previous.operation.at < 300_000)
        )
          throw new ConflictError(
            "Complete or cancel the pending account operation",
          );
        const session = tx.state.sessionId
          ? await tx.get<Session>("session", tx.state.sessionId)
          : undefined;
        if (session?.ownerId === actor.userId) {
          if (
            session.status === "starting" ||
            (await tx.get("lease", "transition"))
          )
            throw new ConflictError(
              "Wait for the current session transition before changing credentials",
            );
          await tx.put("lease", "transition", {
            id: operation.id,
            createdAt: operation.at,
          });
        }
        const id = previous?.id ?? randomUUID();
        const account: Account = {
          ...previous,
          id,
          userId: actor.userId,
          hostId: tx.state.config.hostId,
          rootPath: path.posix.join(
            this.hosts.get(tx.state.config.hostId).rootPath,
            `auth-${id}`,
          ),
          operation,
        };
        await tx.put("account", String(actor.userId), account);
        return { account, session };
      },
    );
    try {
      if (session?.ownerId === actor.userId)
        await this.command(account.hostId, "session.terminate", {
          sessionId: session.id,
        });
      await this.store.transact(groupId, async (tx) => {
        const current = await tx.get<Account>("account", String(actor.userId));
        if (current?.operation?.id !== operation.id)
          throw new ConflictError("Account changed during login");
        // A new profile fences late credential-refresh events from the previous account.
        const id = randomUUID();
        await tx.put("account", String(actor.userId), {
          id,
          userId: actor.userId,
          hostId: account.hostId,
          rootPath: path.posix.join(
            this.hosts.get(account.hostId).rootPath,
            `auth-${id}`,
          ),
          authMode: "api-key",
          sealed: this.secrets.seal(material, `account:${actor.userId}:${id}`),
        } satisfies Account);
        if (
          session?.ownerId === actor.userId &&
          tx.state.sessionId === session.id
        )
          tx.state.sessionId = null;
        await tx.remove("thread", String(actor.userId));
        await tx.emit("account.connected", { userId: actor.userId });
      });
      return { connected: true };
    } finally {
      await this.clearAccountOperation(groupId, actor.userId, operation.id);
    }
  }
  async disconnect(groupId: number, actor: WorkflowActor) {
    const operation = { id: randomUUID(), at: Date.now() };
    const { account, session, hostId } = await this.store.transact(
      groupId,
      async (tx) => {
        const account = await tx.get<Account>("account", String(actor.userId)),
          session = tx.state.sessionId
            ? await tx.get<Session>("session", tx.state.sessionId)
            : undefined;
        if (account?.operation && Date.now() - account.operation.at < 300_000)
          throw new ConflictError("Account operation is in progress");
        if (session?.ownerId === actor.userId) {
          if (session.status === "starting")
            throw new ConflictError(
              "Wait for Codex to finish starting before disconnecting",
            );
          if (await tx.get("lease", "transition"))
            throw new ConflictError("Operator transition in progress");
          await tx.put("lease", "transition", {
            id: operation.id,
            createdAt: operation.at,
          });
        }
        if (account) {
          account.operation = operation;
          await tx.put("account", String(actor.userId), account);
        }
        return { account, session, hostId: tx.state.config.hostId };
      },
    );
    try {
      if (session?.ownerId === actor.userId)
        await this.command(hostId, "session.terminate", {
          sessionId: session.id,
        });
      if (account?.loginId)
        await this.command(hostId, "codex.auth.login.cancel", {
          authProfileId: account.id,
          vmHostId: hostId,
          rootPath: account.rootPath,
          loginId: account.loginId,
        });
      await this.store.transact(groupId, async (tx) => {
        const current = await tx.get<Account>("account", String(actor.userId));
        if (current?.operation?.id === operation.id)
          await tx.remove("account", String(actor.userId));
        if (
          session?.ownerId === actor.userId &&
          tx.state.sessionId === session.id
        )
          tx.state.sessionId = null;
        await tx.remove("thread", String(actor.userId));
        await tx.emit("account.disconnected", { userId: actor.userId });
      });
    } finally {
      await this.clearAccountOperation(groupId, actor.userId, operation.id);
    }
  }
  private async clearAccountOperation(
    groupId: number,
    userId: number,
    operationId: string,
  ) {
    await this.store.transact(groupId, async (tx) => {
      if (
        (await tx.get<{ id: string }>("lease", "transition"))?.id ===
        operationId
      )
        await tx.remove("lease", "transition");
      const current = await tx.get<Account>("account", String(userId));
      if (current?.operation?.id === operationId) {
        delete current.operation;
        await tx.put("account", String(userId), current);
      }
    });
  }
  async ensureSession(groupId: number, actor: WorkflowActor): Promise<Session> {
    const pending = await this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      if (await tx.get("lease", "transition"))
        throw new ConflictError("Operator transition in progress");
      const previous = tx.state.sessionId
        ? await tx.get<Session>("session", tx.state.sessionId)
        : undefined;
      if (previous?.status === "ready") return { existing: previous };
      if (
        previous?.status === "starting" &&
        Date.now() - (previous.startedAt ?? Date.now()) < 300_000
      )
        throw new ConflictError("Codex is starting");
      if (previous)
        await this.command(tx.state.config.hostId, "session.terminate", {
          sessionId: previous.id,
        });
      const account = await tx.get<Account>("account", String(actor.userId));
      if (!account?.sealed || account.operation)
        throw new ConflictError("Connect ChatGPT or an OpenAI API key first");
      const session: Session = {
        id: randomUUID(),
        ownerId: actor.userId,
        active: false,
        status: "starting",
        startedAt: Date.now(),
        threadId: (await tx.get<{ id: string }>("thread", String(actor.userId)))
          ?.id,
      };
      tx.state.sessionId = session.id;
      await tx.put("session", session.id, session);
      return { state: tx.state, account, session };
    });
    if (pending.existing) return pending.existing;
    const { state, account, session } = pending;
    try {
      await this.prepare(groupId);
      const root = this.root(state);
      const response = VmSessionStartedResponseEnvelopeSchema.parse(
        await this.command(state.config.hostId, "session.start", {
          sessionId: session.id,
          runId: state.id,
          runStepId: randomUUID(),
          nodeId: randomUUID(),
          workspaceId: state.id,
          vmHostId: state.config.hostId,
          runtimeProfileId: state.id,
          authProfileId: account.id,
          layout: {
            rootPath: root,
            workspacePath: `${root}/workspace`,
            codexHomePath: `${root}/codex-home`,
            artifactsPath: `${root}/artifacts`,
            cachePath: `${root}/cache`,
          },
          runtimeSnapshot: {
            dockerPolicy: { gpus: "none" },
            containerImage: this.hosts.get(state.config.hostId).image,
            modelDefaults: { ...assistantSettings(state.config) },
            codexConfig: {
              model: state.config.codexModel,
              approvalPolicy: "on-request",
              sandbox: "danger-full-access",
            },
          },
          inputPayload: {},
          initialTurnMode: "deferred",
          persistExtendedHistory: true,
          ...(session.threadId ? { codexThreadId: session.threadId } : {}),
          auth: {
            provider: "openai",
            authMode:
              account.authMode === "api-key"
                ? "openai_api_key"
                : "codex_chatgpt",
            metadata:
              account.authMode === "api-key"
                ? {
                    openAiApiKeyMaterial: this.secrets.open<ApiKeyMaterial>(
                      account.sealed!,
                      `account:${actor.userId}:${account.id}`,
                    ),
                  }
                : {
                    codexAuthMaterial: this.secrets.open<CodexAuthMaterial>(
                      account.sealed!,
                      `account:${actor.userId}:${account.id}`,
                    ),
                  },
          },
        }),
      );
      session.threadId = response.data.codexThreadId;
      session.status = "ready";
      await this.store.transact(groupId, async (tx) => {
        await tx.put("session", session.id, session);
        await tx.put("thread", String(actor.userId), {
          id: session.threadId,
        });
        await tx.emit("session.ready", { sessionId: session.id });
      });
      return session;
    } catch (error) {
      await this.store.transact(groupId, async (tx) => {
        session.status = "error";
        await tx.put("session", session.id, session);
      });
      throw error;
    }
  }
  async chat(
    groupId: number,
    actor: WorkflowActor,
    text: string,
    steer: boolean,
    expectedTurnId?: string,
  ) {
    z.string().min(1).max(100_000).parse(text);
    const session = await this.ensureSession(groupId, actor);
    const outcome = await this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      if (await tx.get("lease", "transition"))
        throw new ConflictError("Operator transition in progress");
      if (tx.state.sessionId !== session.id)
        throw new ConflictError("Codex session changed");
      const activeSession = (await tx.get<Session>("session", session.id))!;
      if (activeSession.retryPending)
        throw new ConflictError(
          "The assistant is recovering the previous turn. Wait for recovery or interrupt the retry.",
        );
      if (
        expectedTurnId !== undefined &&
        (!steer || !activeSession.active || activeSession.turnId !== expectedTurnId)
      )
        throw new ConflictError(
          "The turn you were steering has ended. Your message was not sent.",
        );
      if (!steer && activeSession.active)
        throw new ConflictError(
          "The assistant is working. Wait for completion or steer the current turn.",
        );
      if (steer && (!activeSession.active || !activeSession.turnId))
        throw new ConflictError(
          "Wait for an active assistant turn before steering.",
        );
      if (!steer) {
        activeSession.turnSettings = assistantSettings(tx.state.config);
        delete activeSession.turnId;
      }
      await tx.emit("chat.user", {
        text,
        userId: actor.userId,
        sessionId: session.id,
        steer,
        ...(activeSession.turnSettings
          ? { assistantSettings: { ...activeSession.turnSettings } }
          : {}),
      });
      // Reserve the turn before releasing the workspace lock. In particular,
      // restore must not race an accepted turn whose started event is still in flight.
      activeSession.active = true;
      await tx.put("session", session.id, activeSession);
      try {
        return {
          result: await this.command(
            tx.state.config.hostId,
            steer ? "session.turn.steer" : "session.turn.start",
            {
              sessionId: session.id,
              codexThreadId: session.threadId,
              input: [{ type: "text", text }],
              ...(steer
                ? { codexTurnId: activeSession.turnId }
                : {
                    overrides: { ...activeSession.turnSettings! },
                  }),
            },
          ),
        };
      } catch (error) {
        // A timed-out start may still be running. Preserve the active marker
        // until Codex reports completion or the operator stops the session.
        await tx.emit("session.turn.uncertain", { sessionId: session.id });
        return { error };
      }
    });
    if ("error" in outcome) throw outcome.error;
    return outcome.result;
  }
  async sessionControl(
    groupId: number,
    actor: WorkflowActor,
    operation: "interrupt" | "approval" | "terminate",
    data: Record<string, unknown>,
  ) {
    return this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      if (await tx.get("lease", "transition"))
        throw new ConflictError("Operator transition in progress");
      if (!tx.state.sessionId)
        throw new ConflictError("No active Codex session");
      const session = await tx.get<Session>("session", tx.state.sessionId);
      if (operation === "terminate") {
        await this.command(tx.state.config.hostId, "session.terminate", {
          sessionId: tx.state.sessionId,
          reason: "Operator requested a session restart",
        });
        if (session) {
          session.active = false;
          session.status = "closed";
          await tx.put("session", session.id, session);
        }
        tx.state.sessionId = null;
        await tx.emit("session.closed", { userId: actor.userId });
        return { closed: true };
      }
      const response = await this.command(
        tx.state.config.hostId,
        operation === "interrupt"
          ? "session.interrupt"
          : "session.approval.respond",
        {
          ...data,
          sessionId: tx.state.sessionId,
          ...(operation === "interrupt"
            ? {
                codexThreadId: session?.threadId,
                codexTurnId: session?.turnId,
              }
            : {}),
        },
      );
      if (operation !== "interrupt" || !session) return response;
      const ack = cancelledRetry.safeParse(response);
      if (!ack.success) return response;

      // The broker can beat the VM outbox. This snapshot already accounts
      // for every event before the next sequence, including the retry
      // announcement itself. Older events can still be saved for history.
      const { codexTurnId, result } = ack.data.data;
      const { vmEventStreamId, vmEventSeqBoundary } = result;
      if (session.streamId !== vmEventStreamId || (session.sourceSeq ?? -1) < vmEventSeqBoundary) {
        session.streamId = vmEventStreamId;
        session.sourceSeq = vmEventSeqBoundary - 1;
        // An already stopped source can still emit its exit after a new
        // request has reserved the session but before its ID is known.
        if (result.interruptedTurnId && result.interruptedTurnId !== codexTurnId) {
          session.retiredTurnIds = [
            ...(session.retiredTurnIds ?? []), result.interruptedTurnId,
          ].slice(-128);
        }
        session.retryPending = false;
        delete session.blockingTurnId;
        session.active = codexTurnId !== null;
        session.turnId = codexTurnId ?? undefined;
        await tx.put("session", session.id, session);
        await tx.emit("session.retry.cancelled", { sessionId: session.id, turnId: codexTurnId });
      }
      return response;
    });
  }
  async codexModels(groupId: number, actor: WorkflowActor) {
    // The current operator selects the assistant; group defaults remain admin-only.
    const session = await this.ensureSession(groupId, actor);
    const state = await this.store.transact(groupId, async (tx) => tx.state);
    return this.command(state.config.hostId, "workflow.models", {
      sessionId: session.id,
    });
  }
  async ingestSession(hostId: string, event: VmSessionEventPayload) {
    const groupId = this.workspaceGroups.get(event.workspaceId);
    if (!groupId) throw new NotFoundError("Workspace", event.workspaceId);
    await this.store.transact(groupId, async (tx) => {
      if (tx.state.config.hostId !== hostId) throw new ForbiddenError();
      const session = await tx.get<Session>("session", event.sessionId);
      if (!session) throw new ForbiddenError("Unknown session");
      const detached = event.payload.detachedReview === true;
      const primaryThread =
        !session.threadId ||
        !event.codexThreadId ||
        session.threadId === event.codexThreadId;
      const inOrder =
        session.streamId !== event.vmEventStreamId ||
        event.seq > (session.sourceSeq ?? -1);
      // Keep pre-interrupt events in history, but never forward a newly
      // emitted start or completion for a cancelled attempt to a new chat.
      const retired = event.codexTurnId && session.retiredTurnIds?.includes(event.codexTurnId);
      if (
        !detached &&
        (!primaryThread || (inOrder && retired)) &&
        (event.eventType === "turn.started" || event.eventType === "turn.completed")
      ) {
        return;
      }
      if (inOrder) {
        session.streamId = event.vmEventStreamId ?? undefined;
        session.sourceSeq = event.seq;
      }
      // Only the source can resolve a pending retry. A rejected turn/start
      // has no source ID, so no physical completion can resolve it.
      if (
        event.eventType === "turn.completed" &&
        !detached &&
        (session.retryPending
          ? !session.turnId || session.turnId !== event.codexTurnId
          : session.turnId && event.codexTurnId && session.turnId !== event.codexTurnId)
      ) {
        if (inOrder && event.codexTurnId && event.codexTurnId === session.blockingTurnId) {
          delete session.blockingTurnId;
          await tx.put("session", session.id, session);
        }
        return;
      }
      if (inOrder && !detached && primaryThread) {
        if (
          event.codexThreadId &&
          (event.eventType === "thread.started" || event.eventType === "turn.started")
        ) {
          session.threadId ??= event.codexThreadId;
        }
        if (event.eventType === "turn.started") {
          // A worker on the resumed thread may be blocking the retry. Keep
          // the logical source as the interrupt target until dispatch.
          const pending = pendingRetryTarget.safeParse(event.payload.pendingLogicalTurnRetry).data;
          const blocking = pending && !event.payload.logicalTurnRetryStarted &&
            pending.params?.delivery !== "detached" &&
            (!pending.params?.threadId || pending.params.threadId === session.threadId);
          session.retryPending = !!blocking;
          session.active = true;
          session.turnId = blocking ? pending.turnId : event.codexTurnId ?? undefined;
          session.blockingTurnId = blocking && event.codexTurnId !== session.turnId
            ? event.codexTurnId ?? undefined
            : undefined;
        } else if (
          event.eventType === "turn.completed" ||
          event.eventType === "thread.closed" ||
          (event.eventType === "session.error" &&
            event.rawPayload?.method === "yp-live-workflow/logicalTurnRetry/error")
        ) {
          session.retryPending = codexSessionEventWillRetry(event.payload);
          session.active = session.retryPending;
          if (event.eventType === "thread.closed") delete session.blockingTurnId;
          if (session.retryPending && event.eventType === "turn.completed") {
            session.turnId ??= event.codexTurnId ?? undefined;
          }
          if (!session.retryPending) {
            // A live or recovered success can leave another worker running.
            // The VM can also explicitly confirm an idle thread with null.
            const worker = event.payload.activeTurnId === undefined
              ? session.blockingTurnId
              : event.payload.activeTurnId;
            if (event.eventType === "turn.completed" && typeof worker === "string" && worker) {
              session.turnId = worker;
              session.active = true;
            }
            delete session.blockingTurnId;
            if (event.eventType === "thread.closed") session.status = "closed";
            if (event.eventType === "session.error") session.status = "error";
          }
        }
      }
      await tx.put("session", session.id, session);
      if (event.eventType !== "codex.raw")
        await tx.emit(
          "session.event",
          {
            sessionId: session.id,
            eventType: event.eventType,
            payload:
              event.eventType === "approval.requested"
                ? {
                    ...event.payload,
                    method: event.rawPayload?.method ?? "approval",
                  }
                : event.payload,
            turnId: event.codexTurnId ?? null,
            itemId: event.itemId ?? null,
          },
          `${session.id}:${event.vmEventStreamId ?? "legacy"}:${event.seq}`,
        );
    });
  }
  async ingestAuth(hostId: string, payload: VmCodexAuthMaterialUpdatedPayload) {
    for (const groupId of await this.store.groups()) {
      await this.store.transact(groupId, async (tx) => {
        if (tx.state.config.hostId !== hostId) return;
        const account = (await tx.list<Account>("account")).find(
          (a) => a.id === payload.authProfileId,
        );
        if (!account || account.authMode === "api-key" || account.operation)
          return;
        if (
          account.fingerprint &&
          account.fingerprint !== payload.baseFingerprintSha256
        )
          return;
        const session = await tx.get<Session>("session", payload.sessionId);
        if (session?.ownerId !== account.userId) throw new ForbiddenError();
        account.sealed = this.secrets.seal(
          payload.authMaterial,
          `account:${account.userId}:${account.id}`,
        );
        account.fingerprint = payload.currentFingerprintSha256;
        await tx.put("account", String(account.userId), account);
      });
    }
  }
  async updateGraph(
    groupId: number,
    actor: WorkflowActor,
    graph: unknown,
    revision: number,
  ) {
    let parsed = graphSchema.parse(graph);
    await this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      if (tx.state.revision !== revision)
        throw new ConflictError("Graph changed; reload before saving");
      const requested = parsed;
      if (
        parsed.nodes.some(
          (n) =>
            n.enabled &&
            tx.state.graph.nodes.find((p) => p.id === n.id)?.enabled === false,
        )
      )
        parsed = reconnectEnabledTemplateAgents(
          parsed,
          tx.state.graph,
          (await loadPackage(tx.state.config.packageId)).graph,
        );
      await this.command(tx.state.config.hostId, "workflow.graph", {
        groupId,
        workspaceId: tx.state.id,
        rootPath: this.root(tx.state),
        graph: parsed,
      });
      tx.state.graph = parsed;
      tx.state.revision++;
      await tx.emit("graph.updated", { revision: tx.state.revision });
      if (fingerprint(requested.edges) !== fingerprint(parsed.edges))
        await tx.emit("graph.dependencies_restored", {
          revision: tx.state.revision,
          message:
            "Restored the optional template agent connections and removed their direct bypass.",
        });
    });
  }
  async packageSnapshot(groupId: number): Promise<PackageSnapshot> {
    const { state, approvedHash } = await this.store.transact(
      groupId,
      async (tx) => ({
        state: tx.state,
        approvedHash: await tx.get<string>("workspace", "sourceHash"),
      }),
    );
    const response = z
      .object({
        data: z.object({
          files: z.unknown(),
          runtimeImage: z.string().regex(/^sha256:[a-f0-9]{64}$/),
        }),
      })
      .parse(
        await this.command(state.config.hostId, "workflow.snapshot", {
          groupId,
          workspaceId: state.id,
          rootPath: this.root(state),
          ...(approvedHash ? { approvedHash } : {}),
        }),
      );
    const snapshot = {
      ...validatePackage(response.data.files, approvedHash),
      runtimeImage: response.data.runtimeImage,
    };
    const manifest = executionManifest(snapshot.files);
    return this.store.transact(groupId, async (tx) => {
      if (tx.state.revision !== state.revision)
        throw new ConflictError(
          "Configuration changed during validation; try again",
        );
      if (fingerprint(tx.state.graph) !== fingerprint(snapshot.graph)) {
        tx.state.graph = snapshot.graph;
        tx.state.revision++;
        await tx.emit("graph.updated", { revision: tx.state.revision });
      }
      await tx.put("source", snapshot.hash, snapshot);
      await tx.put("workspace", "sourceHash", snapshot.hash);
      if (!(await tx.get("source-revision", snapshot.hash)))
        await tx.put("source-revision", snapshot.hash, {
          hash: snapshot.hash,
          at: new Date().toISOString(),
          version: manifest.version,
          agents: snapshot.graph.nodes.filter((n) => n.kind === "agent").length,
        });
      await tx.put("workspace", "manifest", manifest);
      return snapshot;
    });
  }
  async revisions(groupId: number) {
    return this.store.transact(groupId, async (tx) => ({
      currentHash: await tx.get<string>("workspace", "sourceHash"),
      revisions: (await tx.list<YpWorkflowRevision>("source-revision")).sort(
        (a, b) => b.at.localeCompare(a.at),
      ),
    }));
  }
  async revision(groupId: number, hash: string) {
    z.string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(hash);
    return this.store.transact(groupId, async (tx) => {
      const snapshot = await tx.get<PackageSnapshot>("source", hash);
      if (!snapshot) throw new NotFoundError("Package revision", hash);
      return { hash, files: snapshot.files };
    });
  }
  async restoreRevision(
    groupId: number,
    actor: WorkflowActor,
    hash: string,
    revision: number,
  ) {
    z.string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(hash);
    return this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      if (tx.state.revision !== revision)
        throw new ConflictError("The draft changed; reload before restoring");
      const session = tx.state.sessionId
        ? await tx.get<Session>("session", tx.state.sessionId)
        : undefined;
      if (
        tx.state.activeRunId ||
        session?.active ||
        session?.status === "starting"
      )
        throw new ConflictError(
          "Finish or cancel the active run and stop the Codex turn before restoring",
        );
      const snapshot = await tx.get<PackageSnapshot>("source", hash);
      if (!snapshot) throw new NotFoundError("Package revision", hash);
      const restored = validatePackage(snapshot.files, hash);
      if (restored.hash !== hash)
        throw new ConflictError(
          "Package source does not match the saved revision",
        );
      const result = z
        .object({
          data: z.object({ hash: z.literal(hash), backup: z.string() }),
        })
        .parse(
          await this.command(
            tx.state.config.hostId,
            "workflow.restore",
            {
              groupId,
              workspaceId: tx.state.id,
              rootPath: this.root(tx.state),
              approvedHash: hash,
              files: snapshot.files,
            },
            300_000,
          ),
        );
      tx.state.graph = restored.graph;
      tx.state.revision++;
      await tx.put("workspace", "sourceHash", hash);
      await tx.put("workspace", "manifest", executionManifest(restored.files));
      await tx.emit("package.restored", {
        hash,
        userId: actor.userId,
        backup: result.data.backup,
        revision: tx.state.revision,
      });
      return { hash, backup: result.data.backup };
    });
  }
  async storage(groupId: number, actor: WorkflowActor, prune = false) {
    if (!actor.admin) throw new ForbiddenError();
    return this.store.transact(groupId, async (tx) => {
      const unsettled = new Set(
        (await tx.list<{ runId: string; status: string }>("usage"))
          .filter((u) => u.status !== "settled")
          .map((u) => u.runId),
      );
      const runs = (await tx.list<YpWorkflowRun>("run")).filter(
        (run) =>
          ["completed", "cancelled"].includes(run.status) &&
          run.id !== tx.state.activeRunId &&
          !run.reservedMicros &&
          !unsettled.has(run.id) &&
          Date.parse(run.completedAt ?? run.createdAt) <
            Date.now() - 30 * 86400_000,
      );
      const eligible: string[] = [];
      for (const run of runs)
        if (!(await tx.get("run-pruned", run.id))) eligible.push(run.id);
      const location = {
        groupId,
        workspaceId: tx.state.id,
        rootPath: this.root(tx.state),
      };
      let removed = 0;
      if (prune && eligible.length) {
        const runIds = eligible.slice(0, 100);
        const result = z
          .object({
            data: z.object({ removed: z.number().int().nonnegative() }),
          })
          .parse(
            await this.command(tx.state.config.hostId, "workflow.prune", {
              ...location,
              runIds,
            }),
          );
        removed = result.data.removed;
        for (const id of runIds)
          await tx.put("run-pruned", id, { at: new Date().toISOString() });
        await tx.emit("storage.pruned", {
          runIds,
          userId: actor.userId,
          removed,
        });
      }
      const disk = z
        .object({
          data: z.object({
            availableBytes: z.number().nonnegative(),
            minimumFreeBytes: z.number().nonnegative(),
          }),
        })
        .parse(
          await this.command(
            tx.state.config.hostId,
            "workflow.storage",
            location,
          ),
        );
      return {
        ...disk.data,
        eligibleRuns: eligible.length - removed,
        removed,
      };
    });
  }
  async draftRun(
    groupId: number,
    actor: WorkflowActor,
    mode: "trial" | "bulk",
    assetIds: string[],
    sampleCount = 5,
    targetNodeId?: string,
    reuse?: { runId: string; fromNodeId: string },
  ) {
    const state = await this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      return tx.state;
    });
    if (!assetIds.length)
      throw new ValidationError("Select at least one input file");
    const snapshot = await this.packageSnapshot(groupId);
    const plannedRevision = await this.store.transact(
      groupId,
      async (tx) => tx.state.revision,
    );
    const connectorSnapshots = await this.connectors.snapshotBindings(
      groupId,
      actor.userId,
      snapshot.graph,
    );
    const assets = await this.store.transact(groupId, async (tx) =>
      Promise.all(
        assetIds.map(async (id) => {
          const asset = await tx.get<YpWorkflowAsset>("asset", id);
          if (!asset) throw new NotFoundError("Asset", id);
          return asset;
        }),
      ),
    );
    const response = z
      .object({
        data: z.object({ inputCount: z.number().int().positive() }),
      })
      .parse(
        await this.command(
          state.config.hostId,
          "workflow.inputs",
          {
            groupId,
            workspaceId: state.id,
            rootPath: this.root(state),
            runtimeImage: snapshot.runtimeImage,
            assets,
          },
        ),
      );
    return this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      if (
        tx.state.revision !== plannedRevision ||
        fingerprint(tx.state.graph) !== fingerprint(snapshot.graph)
      )
        throw new ConflictError(
          "The configuration changed during input preparation; try again",
        );
      for (const asset of assets)
        if (!(await tx.get("asset", asset.id)))
          throw new ConflictError("An input was removed during preparation");
      const nodes = snapshot.graph.nodes.filter(
        (n) => n.kind === "agent" && n.enabled,
      );
      if (!nodes.length)
        throw new ValidationError("Enable at least one processing agent");
      const nodeIds = selectedAgents(snapshot.graph, targetNodeId);
      const modelCatalog = this.models.catalog();
      const selectedModels = new Set(
        snapshot.graph.nodes
          .filter((node) => nodeIds.includes(node.id))
          .flatMap((node) => Object.values(node.models)),
      );
      const hash = fingerprint({
        source: snapshot.hash,
        runtimeImage: snapshot.runtimeImage,
        graph: snapshot.graph,
        nodeIds,
        concurrency: tx.state.config.concurrency,
        assets: assets.map((a) => ({ id: a.id, checksum: a.checksum })),
        models: modelCatalog,
        connectors: connectorSnapshots.map((c) => ({
          binding: c.binding,
          readSnapshot: c.readSnapshot,
        })),
        populationCount: response.data.inputCount,
      });
      const trials = (await tx.list<YpWorkflowRun>("run"))
        .filter(
          (r) =>
            r.mode === "trial" &&
            r.status === "completed" &&
            !r.reuse &&
            r.fingerprint === hash &&
            !hasBlockingReservations(r) &&
            !Object.values(r.nodeStates).some((n) => n.failedRecords),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (mode === "bulk" && !trials.length)
        throw new ConflictError(
          "Run a successful trial of this source, graph, model, input and selected agents first; resolve any failed records before bulk approval",
        );
      const run: YpWorkflowRun = {
        id: randomUUID(),
        mode,
        status: mode === "trial" ? "draft" : "awaiting_approval",
        ownerId: actor.userId,
        revision: tx.state.revision,
        sourceHash: snapshot.hash,
        runtimeImage: snapshot.runtimeImage,
        concurrency: tx.state.config.concurrency,
        fingerprint: hash,
        graph: snapshot.graph,
        nodeIds,
        nodeFingerprints: stageFingerprints(snapshot, {
          assets,
          models: modelCatalog,
          concurrency: tx.state.config.concurrency,
          connectors: connectorSnapshots.map((c) => ({
            binding: c.binding,
            readSnapshot: c.readSnapshot,
          })),
        }),
        modelCatalog: modelCatalog.filter((model) =>
          selectedModels.has(model.id),
        ),
        assetIds,
        ...(targetNodeId ? { targetNodeId } : {}),
        nodeCosts: {},
        inputCount:
          mode === "trial"
            ? Math.min(
                z.number().int().min(1).max(20).parse(sampleCount),
                response.data.inputCount,
              )
            : response.data.inputCount,
        budgetMicros:
          mode === "trial"
            ? Math.max(
                0,
                Math.min(
                  tx.state.config.trialBudgetMicros -
                    tx.state.trialSpentMicros -
                    tx.state.trialReservedMicros,
                  tx.state.config.budgetMicros -
                    tx.state.spentMicros -
                    tx.state.reservedMicros,
                ),
              )
            : 0,
        spentMicros: 0,
        reservedMicros: 0,
        nodeStates: {},
        createdAt: new Date().toISOString(),
        ...(mode === "bulk"
          ? {
              estimate: estimateFromTrial(trials[0], response.data.inputCount),
            }
          : {}),
      };
      if (reuse) {
        await planReuse(tx, run, reuse);
        if (mode === "bulk")
          run.estimate = estimateRemainingStages(
            trials[0],
            run.inputCount,
            run.reuse!.nodeIds,
          );
      }
      await tx.put("run", run.id, run);
      for (const connector of connectorSnapshots)
        await tx.put(
          "run-connector",
          `${run.id}:${connector.binding.id}`,
          connector,
        );
      await tx.put("run-models", run.id, modelCatalog);
      await tx.put("run-inputs", run.id, assets);
      await tx.emit("run.created", {
        runId: run.id,
        mode,
        inputCount: run.inputCount,
      });
      return run;
    });
  }
  async startRun(
    groupId: number,
    actor: WorkflowActor,
    id: string,
    approvedBudget?: number,
  ) {
    const snapshot = await this.packageSnapshot(groupId);
    const { run, state, assets } = await this.store.transact(
      groupId,
      async (tx) => {
        this.requireOperator(tx, actor);
        const run = await requireRun(tx, id);
        if (!["draft", "awaiting_approval"].includes(run.status))
          throw new ConflictError("Run is already started");
        if (tx.state.activeRunId)
          throw new ConflictError("Finish or cancel the active run first");
        if (
          run.sourceHash !== snapshot.hash ||
          run.runtimeImage !== snapshot.runtimeImage ||
          run.revision !== tx.state.revision ||
          fingerprint(await tx.get("run-models", id)) !==
            fingerprint(this.models.catalog())
        )
          throw new ConflictError(
            "Source, runtime, prices or configuration changed; create a new trial and estimate",
          );
        if (run.mode === "bulk") {
          run.budgetMicros = money.positive().parse(approvedBudget);
          if (
            run.budgetMicros >
            tx.state.config.budgetMicros -
              tx.state.spentMicros -
              tx.state.reservedMicros
          )
            throw new ConflictError(
              "Approved cap exceeds the workspace allowance",
            );
          if (!run.estimate)
            throw new ConflictError("Cost estimate is missing");
          run.approvedAt = new Date().toISOString();
        }
        if (run.budgetMicros <= 0)
          throw new ConflictError("No trial or workflow allowance remains");
        for (const id of run.reuse?.nodeIds ?? [])
          for (const asset of run.stageOutputs![id].assets)
            if (!(await tx.get("asset", asset.id)))
              throw new ConflictError(
                "A reused stage snapshot was removed; create a new trial",
              );
        run.status = "queued";
        run.preparationId = randomUUID();
        tx.state.activeRunId = id;
        await tx.put("run", id, run);
        await tx.emit("run.queued", {
          runId: id,
          budgetMicros: run.budgetMicros,
        });
        return {
          run,
          state: tx.state,
          assets: await tx.get<YpWorkflowAsset[]>("run-inputs", id),
        };
      },
    );
    try {
      await this.command(state.config.hostId, "workflow.run", {
        groupId,
        workspaceId: state.id,
        rootPath: this.root(state),
        run,
        files: snapshot.files,
        assets,
        concurrency: state.config.concurrency,
      });
    } catch (error) {
      // A lost broker acknowledgement is ambiguous. Keep the active-run lock until the host reports or an operator reconciles.
      await this.store.transact(groupId, async (tx) => {
        await tx.emit("run.dispatch.uncertain", { runId: id });
      });
      throw error;
    }
  }
  private async finalizeConfirmedStop(tx: WorkflowTransaction, run: YpWorkflowRun) {
    if (!confirmedStoppedRun(run) || tx.state.activeRunId !== run.id) return;
    // Replace only the service's own retry instructions. Keep execution
    // diagnostics and outstanding spending decisions visible after a stop.
    if (run.error === resumeStopPending) delete run.error;
    else if (run.error === preparationStopPending) run.error = preparationStopped;
    else if (run.error === failureStopPending) run.error = "Processing failed.";
    const control = await tx.get<RunControl>("run-control", run.id);
    // The execution can finish before the broker replies, including after
    // an API restart. Retire only its resume, leaving stop commands intact.
    if (control?.operation === "resume") await tx.remove("run-control", run.id);
    if (!run.completionPendingStop) return;
    // A legacy cancellation uses a pause command to verify the stop. Its
    // matching cleanup can arrive before the broker returns that command.
    if (control?.operation === "cancel") return this.confirmCancellation(tx, run);
    delete run.completionPendingStop;
    if (hasBlockingReservations(run)) {
      run.error = "Processing stopped. Reconcile outstanding usage before resuming.";
      return;
    }
    delete run.preparationId;
    delete run.pauseUnconfirmed;
    delete run.error;
    run.status = "completed";
    run.completedAt = new Date().toISOString();
    tx.state.activeRunId = null;
    await tx.emit("run.completed", {
      runId: run.id,
      ...(run.executionId ? { executionId: run.executionId } : {}),
    });
  }
  private async confirmCancellation(tx: WorkflowTransaction, run: YpWorkflowRun) {
    if (tx.state.activeRunId !== run.id) return;
    if (run.status === "paused") {
      run.status = "cancelled";
      delete run.pauseUnconfirmed;
      await tx.emit("run.cancel", { runId: run.id });
    } else if (run.status !== "cancelled") return;
    if (run.completionPendingStop) delete run.error;
    delete run.completionPendingStop;
    delete run.pendingResumeExecutionId;
    delete run.preparationId;
    run.completedAt = new Date().toISOString();
    await tx.put("run", run.id, run);
    tx.state.activeRunId = null;
    await tx.emit("run.cancel.confirmed", { runId: run.id });
  }
  private requirePreparationQueue(hostId: string) {
    if (!this.broker.supportsSerializedPreparations(hostId))
      throw new ConflictError(
        "The previous preparation may still be writing the checkpoint. Retry pause to confirm it stopped or upgrade the VM agent before resuming.",
        "preparation_stop_unconfirmed",
      );
  }
  async controlRun(
    groupId: number,
    actor: WorkflowActor,
    id: string,
    operation: "pause" | "resume" | "cancel",
    approvedBudget?: number,
    approvedNodeBudgets?: Record<string, number>,
    approvedRecordBudgets?: Record<string, number>,
    resumeRequestId?: string,
  ) {
    const transition = { id: randomUUID(), operation };
    const command = await this.store.transact(groupId, async (tx) => {
      this.requireOperator(tx, actor);
      const run = await requireRun(tx, id);
      const control = await tx.get<RunControl>("run-control", id);
      const liveControl = control && !controlExpired(control) ? control : undefined;
      const pending = liveControl?.awaitingRecovery || liveControl?.awaitingStart ? undefined : liveControl;
      // A stop supersedes a pending resume. Older control records only
      // identified resumes that needed to rebuild the approved inputs.
      const interruptLaunch =
        operation !== "resume" && (liveControl?.operation === "resume" || liveControl?.rebuilding);
      if (pending && !interruptLaunch)
        throw new ConflictError(
          "A run control operation is already in progress",
        );
      if (
        ["completed", "failed"].includes(run.status) ||
        (run.status === "cancelled" && operation !== "cancel")
      )
        throw new ConflictError("Run is already terminal");
      if (tx.state.activeRunId !== id)
        throw new ConflictError("Only the active run can be controlled");
      if (operation === "resume" && run.completionPendingStop)
        throw new ConflictError("The previous execution completed. Retry pause to confirm the replacement has stopped.");
      // An acknowledged stop or matching exit already proves there is no
      // container to cancel. Legacy VMs cannot confirm that stop a second time.
      if (operation === "cancel" && confirmedStoppedRun(run) && !pending) {
        if (control) await tx.remove("run-control", id);
        await this.confirmCancellation(tx, run);
        return;
      }
      // Older agents can confirm a serialized pause but suppress the exit
      // event on cancel. Verify the stop before making cancellation terminal.
      // An already terminal cancellation can also use this path on retry.
      const verifyWithPause = operation === "cancel" &&
        !this.broker.supportsConfirmedCancellation(tx.state.config.hostId);
      const stagedOperation = verifyWithPause && run.status !== "cancelled" ? "pause" : operation;
      // The VM serializes stops behind launch. Block spending now, but allow
      // the entire queued launch plus the stop's own acknowledgement window.
      const rebuilding = operation === "resume" && run.preparationInterrupted === true;
      const wasStopped = confirmedStoppedRun(run);
      const needsQueue = rebuilding && !wasStopped;
      if (needsQueue) this.requirePreparationQueue(tx.state.config.hostId);
      // An unconfirmed pause can leave the first preparation ahead of a
      // rebuild. A stop queued behind that rebuild must cover both windows.
      let queueMs = 0;
      if (needsQueue || run.status === "queued")
        queueMs = workflowPreparationTimeoutMs;
      else if (interruptLaunch)
        queueMs = liveControl?.timeoutMs ??
          (liveControl?.rebuilding ? workflowPreparationTimeoutMs : workflowCommandTimeoutMs);
      const timeoutMs = queueMs + (rebuilding ? workflowPreparationTimeoutMs : workflowCommandTimeoutMs);
      if (
        operation === "resume" &&
        (await tx.list<YpWorkflowUsage>("usage")).some(
          (u) =>
            u.runId === id &&
            u.status !== "settled" &&
            !(
              u.status === "unknown" &&
              (u.evidenceGap !== undefined || u.replacementRequestId !== undefined)
            ),
        )
      )
        throw new ConflictError("Reconcile outstanding usage before resuming");
      if (operation === "resume") {
        if (run.status !== "paused")
          throw new ConflictError("Pause the run before resuming");
        if (approvedBudget !== undefined) {
          const cap = money.positive().parse(approvedBudget);
          // Both allowance balances already exclude this run's outstanding holds.
          const availableToSpend = cap - run.spentMicros - run.reservedMicros;
          if (availableToSpend < 0)
            throw new ConflictError(
              "Approved cap must cover settled and reserved spending",
            );
          if (
            availableToSpend >
              tx.state.config.budgetMicros -
                tx.state.spentMicros -
                tx.state.reservedMicros
          )
            throw new ConflictError(
              "Approved cap exceeds the remaining workspace allowance",
            );
          if (
            run.mode === "trial" &&
            availableToSpend >
              tx.state.config.trialBudgetMicros -
                tx.state.trialSpentMicros -
                tx.state.trialReservedMicros
          )
            throw new ConflictError("Trial allowance exceeded");
          run.budgetMicros = cap;
          await tx.emit("run.allowance.approved", {
            runId: id,
            userId: actor.userId,
            budgetMicros: cap,
          });
        }
        if (approvedNodeBudgets) {
          const caps = z
            .record(z.string(), money.positive())
            .parse(approvedNodeBudgets);
          for (const [nodeId, cap] of Object.entries(caps)) {
            const cost = run.nodeCosts?.[nodeId];
            if (
              !run.nodeIds.includes(nodeId) ||
              cap < (cost?.spentMicros ?? 0) + (cost?.reservedMicros ?? 0) ||
              cap > run.budgetMicros
            )
              throw new ConflictError(
                "Agent allowance must cover committed spending and stay within the run cap",
              );
          }
          run.nodeBudgets = { ...run.nodeBudgets, ...caps };
          await tx.emit("run.agent_allowances.approved", {
            runId: id,
            userId: actor.userId,
            caps,
          });
        }
        if (approvedRecordBudgets) {
          const caps = z
            .record(z.string(), money.positive())
            .parse(approvedRecordBudgets);
          const usage = await tx.list<{
            runId: string;
            nodeId: string;
            recordId?: string;
            actualMicros?: number;
            maximumMicros: number;
            status: string;
          }>("usage");
          for (const [nodeId, cap] of Object.entries(caps)) {
            const records = new Map<string, number>();
            for (const entry of usage.filter(
              (u) => u.runId === id && u.nodeId === nodeId && u.recordId,
            ))
              records.set(
                entry.recordId!,
                (records.get(entry.recordId!) ?? 0) +
                  (entry.status === "settled"
                    ? (entry.actualMicros ?? 0)
                    : entry.maximumMicros),
              );
            if (
              !run.nodeIds.includes(nodeId) ||
              cap > run.budgetMicros ||
              [...records.values()].some((cost) => cost > cap)
            )
              throw new ConflictError(
                "Record allowance must cover committed parent spending and stay within the run cap",
              );
          }
          run.nodeRecordBudgets = { ...run.nodeRecordBudgets, ...caps };
          await tx.emit("run.record_allowances.approved", {
            runId: id,
            userId: actor.userId,
            caps,
          });
        }
        delete run.error;
        run.preparationId = transition.id;
        run.pendingResumeExecutionId = null;
      } else if (run.status === "queued") {
        // A legacy VM can still submit a start after acknowledging the stop.
        run.pendingResumeExecutionId = null;
        // Until run.started proves the checkpoint was written, a resume
        // needs the original inputs, even if recovery delivery is delayed.
        if (stagedOperation === "pause") run.preparationInterrupted = true;
      }
      run.status =
        stagedOperation === "resume"
          ? "running"
          : stagedOperation === "pause"
            ? "paused"
            : "cancelled";
      // Block new spending before dispatch. Keep the stop retryable even if
      // the service restarts before it receives the VM acknowledgement.
      if (stagedOperation === "pause") run.pauseUnconfirmed = true;
      else delete run.pauseUnconfirmed;
      await tx.put("run", id, run);
      await tx.put("run-control", id, { ...transition, at: Date.now(), rebuilding, timeoutMs, verifyWithPause });
      // Link the browser request to this commit without letting the client
      // choose the preparation ID used to authorize VM commands.
      await tx.emit(`run.${stagedOperation}`, {
        runId: id,
        ...(stagedOperation === "resume" && resumeRequestId && { resumeRequestId }),
      });
      const dispatch = { state: tx.state, timeoutMs, verifyWithPause, needsQueue, wasStopped };
      if (rebuilding) {
        // There may be no run.json, or only part of the input/reuse files.
        // Rebuild them from the original approved revision and immutable assets.
        const source = await tx.get<PackageSnapshot>("source", run.sourceHash);
        const assets = await tx.get<YpWorkflowAsset[]>("run-inputs", id);
        if (!source || !assets)
          throw new ConflictError("The approved package or run inputs are unavailable");
        return {
          ...dispatch,
          preparation: { run, files: source.files, assets, concurrency: run.concurrency },
        };
      }
      return { ...dispatch, preparation: undefined };
    });
    if (!command) return;
    const { state, preparation, timeoutMs, verifyWithPause } = command;
    let pauseConfirmed = false;
    let cancelConfirmed = false;
    let needsUpgrade = false;
    try {
      // The broker connection may have changed while the transaction committed.
      if (command.needsQueue) this.requirePreparationQueue(state.config.hostId);
      const response = await this.command(
        state.config.hostId,
        preparation ? "workflow.run" : "workflow.control",
        {
          groupId,
          workspaceId: state.id,
          rootPath: this.root(state),
          ...(preparation ?? {
            runId: id,
            operation: verifyWithPause ? "pause" : operation,
            ...(operation === "resume" ? { preparationId: transition.id } : { controlId: transition.id }),
          }),
        },
        timeoutMs,
      );
      if (operation === "resume") {
        const result = resumeResponse.parse(response).data;
        if (result?.accepted === false) {
          pauseConfirmed = !preparation && result.runId === id &&
            result.operation === "resume" && result.pauseConfirmed === true;
          throw new ConflictError(
            "The run did not resume. Review its latest status before trying again.",
            "resume_declined",
          );
        }
        if (result?.accepted === undefined) {
          const unconfirmed = await this.store.transact(groupId, async (tx) => {
            const run = await requireRun(tx, id);
            return run.status === "paused" && run.pendingResumeExecutionId !== undefined;
          });
          if (unconfirmed)
            throw new ConflictError(
              "The VM did not confirm whether processing restarted. Retry pause to confirm it has stopped.",
              "resume_unconfirmed",
            );
        }
      }
      // Older hosts can acknowledge a stop before a queued launch reaches
      // Docker. Keep the stop retryable until a serialized stop or an exit.
      if (operation === "pause" || verifyWithPause)
        pauseConfirmed = confirmedPause.safeParse(response).data?.data.runId === id;
      else if (operation === "cancel")
        cancelConfirmed = confirmedCancellation.safeParse(response).data?.data.runId === id;
    } catch (error) {
      const declined = error instanceof ConflictError && error.code === "resume_declined";
      await this.store.transact(groupId, async (tx) => {
        // A later pause or cancellation owns the outcome of a superseded rebuild.
        const control = await tx.get<RunControl>("run-control", id);
        if (control?.id !== transition.id) return;
        const run = await requireRun(tx, id);
        // A refusal rules out the replacement, but ownership checks can
        // refuse before Docker cleanup. Require separate proof of the stop.
        if (
          declined && (pauseConfirmed || !controlExpired(control)) &&
          (run.status === "running" || run.status === "paused")
        ) {
          const stopped = pauseConfirmed || confirmedStoppedRun(run) || run.completionPendingStop ||
            (run.executionId !== undefined && control.stoppedExecutionId === run.executionId) ||
            (command.wasStopped && run.status === "running" && run.pendingResumeExecutionId === null);
          delete run.pendingResumeExecutionId;
          delete run.preparationId;
          run.status = "paused";
          run.pauseUnconfirmed = !stopped;
          run.error ??= error.message;
          await this.finalizeConfirmedStop(tx, run);
          await tx.put("run", id, run);
        } else if (operation === "resume" && run.status === "running") {
          run.status = "paused";
          run.pauseUnconfirmed = true;
          run.error = declined ? resumeStopPending :
            "The VM did not acknowledge resume. Spending is paused; reconcile outstanding requests before trying again.";
          await tx.put("run", id, run);
        }
        // A cleanup for the previous execution only becomes conclusive once
        // this launch deadline expires. A new operator action supersedes it.
        if (
          operation === "resume" && run.status === "paused" &&
          run.pendingResumeExecutionId === null && run.executionId
        )
          await tx.put("run-control", id, { ...control, awaitingRecovery: true });
        await tx.emit(declined ? "run.resume.declined" : "run.control.uncertain", {
          runId: id, operation,
        });
      });
      throw error;
    } finally {
      await this.store.transact(groupId, async (tx) => {
        const control = await tx.get<RunControl>("run-control", id);
        if (control?.id !== transition.id || control.awaitingRecovery) return;
        if (operation === "resume") {
          // A broker reply alone does not authorize startup. Keep the
          // original deadline until the launch decision, even on older VMs.
          const run = await requireRun(tx, id);
          if (run.status === "running" && run.pendingResumeExecutionId === null) {
            await tx.put("run-control", id, { ...control, awaitingStart: true });
            return;
          }
        } else if (verifyWithPause) {
          const run = await requireRun(tx, id);
          // A matching exit may have arrived while the VM was stopping.
          if (pauseConfirmed || confirmedStoppedRun(run)) await this.confirmCancellation(tx, run);
          else if (tx.state.activeRunId === id) needsUpgrade = true;
        } else if (cancelConfirmed) {
          await this.confirmCancellation(tx, await requireRun(tx, id));
        } else if (pauseConfirmed) {
          const run = await requireRun(tx, id);
          if (run.status === "paused") {
            delete run.pendingResumeExecutionId;
            run.pauseUnconfirmed = false;
            await tx.emit("run.pause.confirmed", { runId: id });
            await this.finalizeConfirmedStop(tx, run);
            await tx.put("run", id, run);
          }
        }
        await tx.remove("run-control", id);
      });
    }
    if (needsUpgrade)
      throw new ConflictError(
        "Spending is paused. The VM could not confirm processing stopped. Upgrade the VM agent and retry cancellation.",
        "cancel_unconfirmed",
      );
  }
  // A resume can expire between the VM's ownership check and run.started.
  // Read the lease under the same workspace lock as the launch decision.
  private async authorizeResumeStart(tx: WorkflowTransaction, run: YpWorkflowRun) {
    const control = await tx.get<RunControl>("run-control", run.id);
    const legacyResume = control && !control.operation;
    if (run.pendingResumeExecutionId !== null && !legacyResume) return true;
    if (
      tx.state.activeRunId !== run.id || !control || control.awaitingRecovery ||
      (control.operation && control.operation !== "resume") ||
      (run.preparationId !== undefined && run.preparationId !== control.id)
    ) return false;
    if (controlExpired(control)) {
      await this.recoverPendingResume(tx, run);
      return false;
    }
    // A legacy {id, at} control has no marker distinguishing a successful
    // start from a pending one. Consume it before the next recovery sweep.
    if (legacyResume || control.awaitingStart) await tx.remove("run-control", run.id);
    return true;
  }
  async runnerEvent(
    groupId: number,
    hostId: string,
    runId: string,
    type: string,
    data: Record<string, YpWorkflowJson>,
    key: string,
  ) {
    return this.store.transact(groupId, async (tx) => {
      if (tx.state.config.hostId !== hostId) throw new ForbiddenError();
      const eventId = fingerprint(key);
      if (await tx.get("runner-event", eventId))
        return type === "run.started" ? { launch: false } : undefined;
      const run = await requireRun(tx, runId);
      if (type === "run.started") {
        if (data.preparationId !== undefined && data.preparationId !== run.preparationId)
          return { launch: false };
        // This event precedes container creation. Decide under the same lock
        // that commits a pause, even if the VM received the commands out of order.
        const deniedResume = run.status === "running" && !await this.authorizeResumeStart(tx, run);
        if (deniedResume || !["queued", "running"].includes(run.status)) {
          // A repeated refusal must not replace the old execution's cleanup
          // identity with an execution the VM never started.
          await tx.put("runner-event", eventId, { runId });
          if (deniedResume && data.preparationId !== undefined) return { launch: false };
          // Legacy hosts may launch despite a refusal. Only this execution's
          // exit (or an explicit VM acknowledgement) can confirm the stop.
          if (
            (run.status === "paused" || run.status === "cancelled") &&
            tx.state.activeRunId === runId &&
            (run.pendingResumeExecutionId === null || deniedResume) &&
            typeof data.executionId === "string" &&
            data.executionId.length > 0 &&
            data.executionId !== run.executionId
          ) {
            // The VM sends run.started only after writing the complete checkpoint.
            // A late start is declined, but the next resume can reuse those files.
            delete run.preparationId;
            delete run.preparationInterrupted;
            run.pendingResumeExecutionId = data.executionId;
            if (run.status === "paused") run.pauseUnconfirmed = true;
            await tx.put("run", runId, run);
          }
          return { launch: false };
        }
        const executionId =
          typeof data.executionId === "string" ? data.executionId : undefined;
        if (
          run.pendingResumeExecutionId === null ||
          (run.executionId && run.executionId !== executionId)
        )
          run.requiresRecoveryExecutionId = true;
        delete run.pendingResumeExecutionId;
        delete run.preparationId;
        delete run.preparationInterrupted;
        run.status = "running";
        run.executionId = executionId;
      }
      const exit = type === "run.completed" || type === "run.failed";
      // Older hosts only reported the Docker client's exit. A failed client
      // needs an explicit confirmation that the container is gone.
      const confirmedExit = type === "run.completed" ||
        (type === "run.failed" && data.pauseUnconfirmed === false);
      const recovery = type === "run.recovered";
      // Null means a replacement has not identified itself yet. An exit
      // of the previous execution cannot prove that the replacement stopped.
      const expectedStop = run.pendingResumeExecutionId === undefined
        ? run.executionId
        : run.pendingResumeExecutionId;
      const interruptedPreparation = recovery && data.preparationInterrupted === true;
      const failedLaunch = recovery && data.launchFailed === true;
      if (failedLaunch && interruptedPreparation) return;
      if (failedLaunch) {
        // If run.started never arrived, only the current attempt ID can
        // identify this failure. After it arrived, use the execution ID.
        const sameAttempt = data.preparationId === run.preparationId &&
          (typeof run.preparationId === "string" || run.status === "queued");
        if (
          tx.state.activeRunId !== runId || data.pauseUnconfirmed !== false ||
          typeof data.executionId !== "string" || !data.executionId ||
          (!sameAttempt && data.executionId !== expectedStop)
        ) return;
      }
      if (run.status === "cancelled") {
        const stopped = expectedStop && data.executionId === expectedStop &&
          (confirmedExit || (recovery && data.pauseUnconfirmed === false && !data.preparationInterrupted));
        // Before run.started the VM has only the preparation attempt to
        // identify. Its receipt cannot attest to a previous or late execution.
        const preparationStopped =
          interruptedPreparation && data.pauseUnconfirmed === false &&
          run.executionId === undefined && (expectedStop === null || expectedStop === undefined) &&
          typeof run.preparationId === "string" && run.preparationId.length > 0 &&
          data.preparationId === run.preparationId;
        if (tx.state.activeRunId === runId && (failedLaunch || stopped || preparationStopped)) {
          await tx.put("runner-event", eventId, { runId });
          await this.confirmCancellation(tx, run);
        }
        return;
      }
      if (run.status === "completed" || run.status === "failed") return;
      const expectedExecution =
        exit || recovery
          ? run.pendingResumeExecutionId ?? run.executionId
          : run.executionId;
      const legacyRecovery = recovery && data.executionId === undefined;
      if (legacyRecovery && (run.requiresRecoveryExecutionId || run.pendingResumeExecutionId !== undefined)) {
        // A retry of the same outbox entry must never count against a later launch.
        await tx.put("runner-event", eventId, { runId });
        await this.observeLegacyRecovery(tx, "notice", run);
        return;
      }
      if (
        type !== "run.started" &&
        !legacyRecovery &&
        !failedLaunch &&
        expectedExecution &&
        data.executionId !== expectedExecution
      )
        return;
      if (failedLaunch) {
        run.status = "paused";
        run.pauseUnconfirmed = false;
        delete run.preparationId;
        delete run.preparationInterrupted;
        delete run.pendingResumeExecutionId;
        run.error = "The VM could not start processing. Resume from the saved checkpoint.";
      } else if (interruptedPreparation) {
        // This notice is only valid before the first execution. A later
        // checkpoint must never be overwritten by replaying preparation.
        if (
          run.executionId || tx.state.activeRunId !== runId ||
          (data.preparationId !== undefined && data.preparationId !== run.preparationId)
        ) return;
        run.status = "paused";
        run.preparationInterrupted = true;
        if (data.pauseUnconfirmed === false) {
          run.pauseUnconfirmed = false;
          delete run.preparationId;
          delete run.pendingResumeExecutionId;
          run.error = preparationStopped;
        } else if (!confirmedStoppedRun(run)) {
          run.pauseUnconfirmed = true;
          run.error = preparationStopPending;
        }
      } else if (recovery) {
        if (run.status === "paused" && run.pauseUnconfirmed === false) return;
        if (run.pendingResumeExecutionId === null) {
          await this.recoverPendingResume(
            tx, run,
            data.pauseUnconfirmed === false && typeof data.executionId === "string"
              ? data.executionId : undefined,
          );
          await tx.put("runner-event", eventId, { runId });
          return;
        }
        if (run.status === "queued" || run.status === "running") {
          run.status = "paused";
          run.error = recoveryMessage;
        }
        if (typeof data.pauseUnconfirmed === "boolean") {
          run.pauseUnconfirmed = data.pauseUnconfirmed;
          if (!data.pauseUnconfirmed) delete run.pendingResumeExecutionId;
        }
      }
      if (
        type === "node.progress" &&
        typeof data.nodeId === "string" &&
        run.nodeIds.includes(data.nodeId)
      ) {
        if (
          data.stageOutput &&
          data.complete &&
          !run.reuse?.nodeIds.includes(data.nodeId)
        ) {
          const output = data.stageOutput as unknown as {
            checksum: string;
            assetIds: string[];
          };
          const assets: YpWorkflowAsset[] = [];
          for (const [part, id] of output.assetIds.entries()) {
            const asset = await tx.get<YpWorkflowAsset>("asset", id);
            if (
              !asset ||
              asset.stagePart?.runId !== run.id ||
              asset.stagePart.nodeId !== data.nodeId ||
              asset.stagePart.part !== part ||
              asset.stagePart.parts !== output.assetIds.length
            )
              throw new ConflictError(
                "Incomplete or mismatched stage snapshot",
              );
            assets.push(asset);
          }
          run.stageOutputs ??= {};
          run.stageOutputs[data.nodeId] = {
            checksum: output.checksum,
            assets,
            originRunId: run.id,
            spentMicros: run.nodeCosts?.[data.nodeId]?.spentMicros ?? 0,
            sourceHash: run.sourceHash,
            fingerprint: run.nodeFingerprints?.[data.nodeId] ?? "",
          };
        }
        if (
          data.sample &&
          run.mode === "trial" &&
          data.nodeId === run.nodeIds[0]
        ) {
          const sample = data.sample as unknown as YpWorkflowSample;
          if (
            sample.recordIds.length !== run.inputCount ||
            new Set(sample.recordIds).size !== sample.recordIds.length
          )
            throw new ConflictError("Trial sample identities are invalid");
          if (run.sample && fingerprint(run.sample) !== fingerprint(sample))
            throw new ConflictError("Trial sample changed during replay");
          run.sample = sample;
        }
        if (typeof data.child === "string") {
          run.childStates ??= {};
          run.childStates[`${data.nodeId}:${data.child}`] = {
            nodeId: data.nodeId,
            label: data.child,
            processed: Number(data.processed ?? 0),
            total: Number(data.total ?? 0),
          };
        } else
          run.nodeStates[data.nodeId] = {
            status: data.complete ? "completed" : "running",
            processed: Number(data.processed ?? 0),
            total: Number(data.total ?? 0),
            failedRecords: Number(
              data.failedRecords ??
                run.nodeStates[data.nodeId]?.failedRecords ??
                0,
            ),
            outputCount:
              typeof data.outputCount === "number"
                ? data.outputCount
                : undefined,
          };
        const at = new Date().toISOString();
        const counts = `${Number(data.processed ?? 0)}/${Number(data.total ?? 0)}`;
        const message = (
          (typeof data.message === "string" && data.message.trim()) ||
          (typeof data.child === "string"
            ? `${data.child.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ")} · ${counts}`
            : data.complete
              ? `Completed · ${counts} records processed`
              : `${counts} records processed`)
        ).slice(0, 1000);
        // Child updates describe current work without replacing parent record counts.
        run.nodeStates[data.nodeId] = {
          ...(run.nodeStates[data.nodeId] ?? {
            status: "running",
            processed: 0,
            total: run.inputCount,
          }),
          message,
          updatedAt: at,
        };
        const previous = run.agentMessages?.at(-1);
        if (previous?.nodeId !== data.nodeId || previous.message !== message)
          run.agentMessages = [
            ...(run.agentMessages ?? []),
            { nodeId: data.nodeId, message, at },
          ].slice(-50);
        if (Array.isArray(data.upstream))
          for (const edge of run.graph.edges.filter(
            (e) =>
              e.target === data.nodeId &&
              (data.upstream as YpWorkflowJson[]).includes(e.source),
          )) {
            run.edgeStates ??= {};
            run.edgeStates[edge.id] = {
              records: Number(data.total ?? 0),
              at: new Date().toISOString(),
            };
          }
      }
      if (exit) {
        const alreadyStopped = confirmedStoppedRun(run);
        const complete = type === "run.completed" && !hasBlockingReservations(run);
        // The old container's exit only becomes conclusive if this attempt
        // also confirms it never launched a replacement.
        if (confirmedExit && run.pendingResumeExecutionId === null && run.executionId) {
          const control = await tx.get<RunControl>("run-control", runId);
          if (control?.operation === "resume" && control.id === run.preparationId)
            await tx.put("run-control", runId, { ...control, stoppedExecutionId: run.executionId });
        }
        // A disconnect may already have paused the run before the old
        // execution's durable success arrives. Its replacement can still launch.
        if (complete && run.pendingResumeExecutionId === null && !run.preparationInterrupted) {
          run.completionPendingStop = true;
          run.error = "The previous execution completed during resume. Retry pause to confirm the replacement has stopped.";
        }
        if (run.status !== "paused")
          run.status = complete && !run.completionPendingStop ? "completed" : "paused";
        // Preserve the active-run lock and immutable snapshot on recoverable
        // execution failures. Resume uses the same paid request IDs/checkpoints.
        if (run.status === "completed")
          run.completedAt = new Date().toISOString();
        // Before run.started, an exit can only attest to the previous
        // execution. Keep the stop available across a legacy response.
        if (run.status === "paused" && !alreadyStopped)
          run.pauseUnconfirmed = !confirmedExit || run.pendingResumeExecutionId === null;
        if (run.status === "completed" || !run.pauseUnconfirmed)
          delete run.pendingResumeExecutionId;
        if (data.error) run.error = String(data.error).slice(0, 2000);
        if (run.status === "paused" && !run.error)
          run.error = run.pendingResumeExecutionId === null
            ? "The previous execution exited during resume. Review the run status before trying again."
            : run.pauseUnconfirmed
              ? failureStopPending
              : "Processing stopped. Reconcile outstanding usage, then resume the same snapshot or cancel.";
        if (run.status !== "paused" && tx.state.activeRunId === runId)
          tx.state.activeRunId = null;
      }
      await tx.put("runner-event", eventId, { runId });
      if (type === "run.completed" && run.completionPendingStop) {
        if (!confirmedStoppedRun(run))
          await tx.emit("run.completion.pending", { ...data, runId }, key);
      } else {
        await tx.emit(type, { ...data, runId }, key);
      }
      await this.finalizeConfirmedStop(tx, run);
      await tx.put("run", runId, run);
      if (type === "run.started") return { launch: true };
    });
  }
}
