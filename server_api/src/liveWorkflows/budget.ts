import type { WorkflowStore, WorkflowTransaction } from "./store.js";
import { ConflictError, NotFoundError, ValidationError } from "./services/errors.js";
import { fingerprint, safeMicros } from "./schemas.js";
import { workflowSocketTimeoutMs } from "./runner/modelLimits.js";
import { stableRequestId } from "./runner/socketClient.js";

export interface UsageReservation extends YpWorkflowUsage {
  recordId?: string;
  fingerprint: string;
  /** An eligible supplemental scrape actually returned HTTP 500. Not approval to resume. */
  supplementalDocumentHttpStatus?: 500;
  result?: YpWorkflowJson;
  createdAt: string;
}

type ModelResponse = { content: string; incompleteReason?: string };

/** Replay the gateway envelope verbatim. Even empty provider text must reach
 * the runner's record-level JSON validation, just as it did on first use. */
function isModelResponse(result: UsageReservation["result"]): result is ModelResponse {
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    typeof result.content !== "string"
  ) return false;
  return result.incompleteReason === undefined ||
    (typeof result.incompleteReason === "string" && !!result.incompleteReason.trim());
}

export function hasSettledModelResponse(
  item: UsageReservation,
): item is UsageReservation & { result: ModelResponse } {
  return item.status === "settled" && !item.creditUsage && isModelResponse(item.result);
}

function isModelRequest(item: UsageReservation) {
  return !item.creditUsage && item.description.startsWith("Model ");
}

export function hasBlockingReservations(run: YpWorkflowRun) {
  const retained = (run.followupTimeoutReservedMicros ?? 0) +
    (run.replacedSearchReservedMicros ?? 0) +
    (run.replacedModelReservedMicros ?? 0);
  return run.reservedMicros !== retained;
}

// The original charge remains reserved. Only its classification changes.
function retainEvidenceGap(
  run: YpWorkflowRun,
  item: UsageReservation,
  reason: NonNullable<YpWorkflowUsage["evidenceGap"]>,
) {
  item.evidenceGap = reason;
  run.followupTimeoutReservedMicros =
    (run.followupTimeoutReservedMicros ?? 0) + item.maximumMicros;
}

export class BudgetService {
  constructor(private readonly store: WorkflowStore) {}
  async reserve(
    groupId: number,
    input: {
      id: string;
      runId: string;
      nodeId: string;
      recordId?: string;
      maximumMicros: number;
      request: unknown;
      description: string;
      creditUsage?: Omit<YpWorkflowCreditUsage, "actualCredits">;
      requestLimit?: { key: string; maximum: number };
    },
  ): Promise<{ reservation: UsageReservation; cached: boolean }> {
    safeMicros(input.maximumMicros);
    const outcome = await this.store.transact(groupId, async (tx) => {
      const hash = fingerprint(input.request);
      let reservationId = input.id;
      let existing = await tx.get<UsageReservation>("usage", reservationId);
      // Only a replay of the identical original request can use its authorized
      // replacement. Retain the original fingerprint and bill the new ID once.
      let replacesRequestId: string | undefined;
      if (existing?.replacementRequestId && !existing.creditUsage) {
        if (
          existing.fingerprint !== hash || existing.runId !== input.runId ||
          existing.nodeId !== input.nodeId || existing.recordId !== input.recordId ||
          existing.description !== input.description || existing.maximumMicros !== input.maximumMicros
        ) throw new ConflictError("Model replacement does not match the original request");
        const replacement = await tx.get<UsageReservation>("usage", existing.replacementRequestId);
        // Authorization alone does not mean the second call was made. Once
        // reserved, that call owns replay even if the original later settles.
        if (!replacement && existing.status === "settled" && existing.result !== null) {
          // Older ledgers could settle malformed data. Only explicit null is
          // a charge-only settlement that leaves a new paid call authorized.
          if (!hasSettledModelResponse(existing))
            throw new ConflictError("The reconciled model response is malformed. Replacement blocked.");
          return { reservation: existing, cached: true };
        }
        if (replacement && replacement.replacesRequestId !== existing.id)
          throw new ConflictError("Model replacement ID already in use");
        replacesRequestId = existing.id;
        reservationId = existing.replacementRequestId;
        existing = replacement;
      }
      if (existing) {
        if (
          existing.fingerprint !== hash ||
          existing.runId !== input.runId ||
          existing.nodeId !== input.nodeId
        )
          throw new ConflictError(
            "Request ID was reused with different contents",
          );
        if (
          existing.status !== "settled" &&
          !(existing.status === "unknown" && existing.evidenceGap !== undefined)
        )
          throw new ConflictError(
            "Request outcome is pending or unknown; reconcile it before retrying",
            "usage_unknown",
          );
        // Once dispatched, the replacement owns replay. A charge alone cannot
        // supply a runner result or authorize another provider call.
        if (isModelRequest(existing) && !hasSettledModelResponse(existing))
          throw new ConflictError(
            `The model ${existing.replacesRequestId ? "replacement" : "request"} was settled without a usable response. Review the charge and start a new run to retry.`,
            "model_response_unavailable",
          );
        return { reservation: existing, cached: true };
      }
      const run = await tx.get<YpWorkflowRun>("run", input.runId);
      if (!run) throw new NotFoundError("Run", input.runId);
      if (run.status !== "running")
        throw new ConflictError("Run is not running", "run_paused");
      if (!run.nodeIds.includes(input.nodeId))
        throw new ConflictError("Agent is outside this approved run");
      const state = tx.state;
      run.nodeCosts ??= {};
      const nodeCost = (run.nodeCosts[input.nodeId] ??= {
        spentMicros: 0,
        reservedMicros: 0,
        requests: 0,
      });
      const nodeLimit =
        run.nodeBudgets?.[input.nodeId] ??
        run.graph.nodes.find((n) => n.id === input.nodeId)?.budgetMicros;
      const recordLimit =
        run.nodeRecordBudgets?.[input.nodeId] ??
        run.graph.nodes.find((n) => n.id === input.nodeId)?.recordBudgetMicros;
      if (recordLimit !== undefined && !input.recordId)
        throw new ConflictError(
          "This agent requires parent-record attribution for its spending cap",
        );
      if (run.reuse?.nodeIds.includes(input.nodeId))
        throw new ConflictError("Reused stages cannot issue new paid requests");
      const recordKey = input.recordId
        ? fingerprint([input.nodeId, input.recordId])
        : undefined;
      const recordCost = recordKey
        ? ((run.recordNodeCosts ??= {})[recordKey] ??= {
            spentMicros: 0,
            reservedMicros: 0,
            requests: 0,
          })
        : undefined;
      const exceeds =
        (recordLimit !== undefined &&
          recordCost!.spentMicros +
            recordCost!.reservedMicros +
            input.maximumMicros >
            recordLimit) ||
        (nodeLimit !== undefined &&
          nodeCost.spentMicros + nodeCost.reservedMicros + input.maximumMicros >
            nodeLimit) ||
        run.spentMicros + run.reservedMicros + input.maximumMicros >
          run.budgetMicros ||
        state.spentMicros + state.reservedMicros + input.maximumMicros >
          state.config.budgetMicros ||
        (run.mode === "trial" &&
          state.trialSpentMicros +
            state.trialReservedMicros +
            input.maximumMicros >
            state.config.trialBudgetMicros);
      if (exceeds) {
        run.status = "paused";
        run.error =
          "The next request would exceed a parent-record, agent, run, or workspace spending limit. Review the approved allowances or cancel this run.";
        await tx.put("run", run.id, run);
        await tx.emit("run.budget_paused", {
          runId: run.id,
          nextRequestMicros: input.maximumMicros,
        });
        return null;
      }
      if (input.requestLimit) {
        const key = `${run.id}:${fingerprint({ nodeId: input.nodeId, key: input.requestLimit.key })}`;
        const count = (await tx.get<number>("request-count", key)) ?? 0;
        if (count >= input.requestLimit.maximum)
          throw new ConflictError(
            "The approved document request limit has been reached",
          );
        await tx.put("request-count", key, count + 1);
      }
      run.reservedMicros += input.maximumMicros;
      nodeCost.reservedMicros += input.maximumMicros;
      nodeCost.requests++;
      if (recordCost) {
        recordCost.reservedMicros += input.maximumMicros;
        recordCost.requests++;
      }
      state.reservedMicros += input.maximumMicros;
      if (run.mode === "trial")
        state.trialReservedMicros += input.maximumMicros;
      const reservation: UsageReservation = {
        id: reservationId,
        runId: run.id,
        nodeId: input.nodeId,
        ...(input.recordId ? { recordId: input.recordId } : {}),
        maximumMicros: input.maximumMicros,
        fingerprint: hash,
        status: "reserved",
        description: input.description,
        createdAt: new Date().toISOString(),
        ...(replacesRequestId ? { replacesRequestId } : {}),
        ...(input.creditUsage?.operation === "search" && {
          replacesRequestId: await tx.get<string>("firecrawl-replaces", input.id),
        }),
        ...(input.creditUsage ? { creditUsage: { ...input.creditUsage } } : {}),
      };
      await tx.put("run", run.id, run);
      await tx.put("usage", reservation.id, reservation);
      await tx.emit("usage.reserved", {
        runId: run.id,
        nodeId: input.nodeId,
        ...(input.recordId ? { recordId: input.recordId } : {}),
        maximumMicros: input.maximumMicros,
      });
      return { reservation, cached: false };
    });
    // Commit the pause before reporting the refused request; throwing inside the transaction rolls it back.
    if (!outcome)
      throw new ConflictError(
        "The next request would exceed a spending limit",
        "budget_exceeded",
      );
    return outcome;
  }
  async settle(
    groupId: number,
    id: string,
    actualMicros: number,
    result: YpWorkflowJson,
    reconcile = false,
  ) {
    safeMicros(actualMicros);
    return this.store.transact(groupId, async (tx) => {
      const item = await tx.get<UsageReservation>("usage", id);
      if (!item) throw new NotFoundError("Usage request", id);
      if (reconcile && item.status !== "unknown")
        throw new ConflictError(
          "Only requests with an unknown outcome can be reconciled",
        );
      if (item.status === "settled") return;
      if (
        reconcile &&
        isModelRequest(item) &&
        result !== null &&
        // Operators must provide the recovered text, an explicit incomplete
        // outcome, or null for a charge-only settlement.
        (!isModelResponse(result) ||
          (result.incompleteReason === undefined && !result.content.trim()))
      )
        throw new ValidationError(
          "A recovered model response requires a content string. Empty content requires a nonempty incompleteReason string. Use null to record only the charge.",
        );
      if (item.creditUsage) {
        const credits =
          result && typeof result === "object" && !Array.isArray(result)
            ? result.creditsUsed
            : undefined;
        if (
          typeof credits !== "number" ||
          !Number.isSafeInteger(credits) ||
          credits < 0 ||
          credits * item.creditUsage.creditMicros !== actualMicros
        )
          throw new ConflictError(
            "Firecrawl settlement requires verified creditsUsed matching the frozen credit price",
          );
        item.creditUsage.actualCredits = credits;
      }
      const run = (await tx.get<YpWorkflowRun>("run", item.runId))!;
      item.status = "settled";
      item.actualMicros = actualMicros;
      item.result = result;
      run.reservedMicros -= item.maximumMicros;
      if (item.evidenceGap)
        run.followupTimeoutReservedMicros =
          (run.followupTimeoutReservedMicros ?? 0) - item.maximumMicros;
      if (item.replacementRequestId && !item.creditUsage)
        run.replacedModelReservedMicros =
          (run.replacedModelReservedMicros ?? 0) - item.maximumMicros;
      else if (item.replacementRequestId)
        run.replacedSearchReservedMicros =
          (run.replacedSearchReservedMicros ?? 0) - item.maximumMicros;
      run.spentMicros += actualMicros;
      if (
        run.mode === "trial" &&
        item.recordId &&
        run.sample?.recordIds.includes(item.recordId)
      ) {
        run.recordCosts ??= {};
        run.recordCosts[item.recordId] =
          (run.recordCosts[item.recordId] ?? 0) + actualMicros;
      }
      const nodeCost = run.nodeCosts?.[item.nodeId];
      const recordCost = item.recordId
        ? run.recordNodeCosts?.[fingerprint([item.nodeId, item.recordId])]
        : undefined;
      if (recordCost) {
        recordCost.reservedMicros -= item.maximumMicros;
        recordCost.spentMicros += actualMicros;
      }
      if (nodeCost) {
        nodeCost.reservedMicros -= item.maximumMicros;
        nodeCost.spentMicros += actualMicros;
      }
      // A retained charge can settle after the runner saved the stage for reuse.
      const output = run.stageOutputs?.[item.nodeId];
      if (output?.originRunId === run.id)
        output.spentMicros = nodeCost?.spentMicros ?? (output.spentMicros ?? 0) + actualMicros;
      tx.state.reservedMicros -= item.maximumMicros;
      tx.state.spentMicros += actualMicros;
      if (run.mode === "trial") {
        tx.state.trialReservedMicros -= item.maximumMicros;
        tx.state.trialSpentMicros += actualMicros;
      }
      if (actualMicros > item.maximumMicros) {
        // A late receipt can arrive after the runner finished and released its lock.
        if (!["completed", "cancelled", "failed"].includes(run.status))
          run.status = "paused";
        run.error =
          "Provider exceeded its configured price bound; pricing must be reconciled";
      }
      await tx.put("run", run.id, run);
      await tx.put("usage", id, item);
      await tx.emit("usage.settled", {
        runId: run.id,
        nodeId: item.nodeId,
        actualMicros,
        requestId: id,
      });
    });
  }
  async unknown(
    groupId: number,
    id: string,
    evidenceGap?: YpWorkflowUsage["evidenceGap"],
  ) {
    return this.store.transact(groupId, async (tx) => {
      const item = await tx.get<UsageReservation>("usage", id);
      if (!item || item.status !== "reserved") return item?.evidenceGap;
      const run = (await tx.get<YpWorkflowRun>("run", item.runId))!;
      if (
        (evidenceGap === "followup_search_timeout" &&
          item.creditUsage?.operation === "search") ||
        ((evidenceGap === "supplemental_document_timeout" ||
          evidenceGap === "supplemental_document_bad_gateway") &&
          item.creditUsage?.operation === "scrape")
      ) {
        retainEvidenceGap(run, item, evidenceGap);
      } else {
        if (
          evidenceGap === "supplemental_document_http_500" &&
          item.creditUsage?.operation === "scrape"
        )
          item.supplementalDocumentHttpStatus = 500;
        if (run.status === "running") run.status = "paused";
        run.error =
          "A paid request has an unknown outcome. Its reservation is retained until reconciled.";
      }
      item.status = "unknown";
      await tx.put("usage", id, item);
      await tx.put("run", run.id, run);
      await tx.emit("usage.unknown", {
        runId: run.id,
        requestId: id,
        ...(item.evidenceGap
          ? { nodeId: item.nodeId, evidenceGap: item.evidenceGap }
          : {}),
      });
      return item.evidenceGap;
    });
  }
  /** Explicit review of one failed scrape. Keep its charge held, without another dispatch. */
  async authorizeSupplementalDocumentRecovery(
    groupId: number,
    runId: string,
    id: string,
    requestFingerprint: string,
  ) {
    return this.store.transact(groupId, async (tx) => {
      const item = await tx.get<UsageReservation>("usage", id);
      const run = await tx.get<YpWorkflowRun>("run", runId);
      if (
        !run ||
        run.status !== "paused" ||
        tx.state.activeRunId !== runId ||
        !item ||
        item.runId !== runId ||
        item.fingerprint !== requestFingerprint ||
        item.status !== "unknown" ||
        item.supplementalDocumentHttpStatus !== 500 ||
        item.creditUsage?.provider !== "firecrawl" ||
        item.creditUsage.operation !== "scrape" ||
        !item.recordId ||
        item.replacementRequestId ||
        item.replacesRequestId
      )
        throw new ConflictError("Scrape is ineligible for reviewed recovery");
      const evidenceGap = "supplemental_document_http_500";
      if (item.evidenceGap === evidenceGap) return;
      if (item.evidenceGap)
        throw new ConflictError("Scrape has a different recovery outcome");

      retainEvidenceGap(run, item, evidenceGap);
      await tx.put("usage", id, item);
      await tx.put("run", runId, run);
      await tx.emit("usage.document_recovery_authorized", {
        runId,
        requestId: id,
        nodeId: item.nodeId,
        evidenceGap,
        reservedMicros: item.maximumMicros,
      });
    });
  }
  /** Operator-only recovery of one specific ambiguous model call. Never retry a replacement. */
  async authorizeModelReplacement(
    groupId: number,
    runId: string,
    id: string,
    requestFingerprint: string,
  ) {
    return this.store.transact(groupId, async (tx) => {
      const original = await tx.get<UsageReservation>("usage", id);
      const run = await tx.get<YpWorkflowRun>("run", runId);
      if (
        !run || run.status !== "paused" || !original || original.runId !== runId ||
        original.fingerprint !== requestFingerprint || original.status !== "unknown" ||
        !isModelRequest(original) ||
        original.replacesRequestId || original.evidenceGap
      ) throw new ConflictError("Model call is ineligible for replacement");
      if (original.replacementRequestId) return original.replacementRequestId;
      const replacementId = stableRequestId("model-replacement:" + original.id);
      if (await tx.get("usage", replacementId))
        throw new ConflictError("Model replacement ID already in use");
      original.replacementRequestId = replacementId;
      run.replacedModelReservedMicros =
        (run.replacedModelReservedMicros ?? 0) + original.maximumMicros;
      await tx.put("run", runId, run);
      await tx.put("usage", id, original);
      await tx.emit("usage.model_replacement_authorized", {
        runId, requestId: id, replacementId, reservedMicros: original.maximumMicros,
      });
      return replacementId;
    });
  }
  /** The original charge stays reserved while the authorized replacement gets its own receipt. */
  async authorizeSearchReplacement(
    groupId: number,
    runId: string,
    id: string,
    requestFingerprint: string,
  ) {
    return this.store.transact(groupId, async (tx) => {
      const original = await tx.get<UsageReservation>("usage", id);
      if (
        !original || original.runId !== runId ||
        original.fingerprint !== requestFingerprint ||
        original.creditUsage?.provider !== "firecrawl" ||
        original.creditUsage.operation !== "search" ||
        original.replacesRequestId || original.evidenceGap || original.status === "settled"
      )
        throw new ConflictError("Search is ineligible for replacement");
      if (original.replacementRequestId) return original.replacementRequestId;
      const run = (await tx.get<YpWorkflowRun>("run", runId))!;
      const replacementId = stableRequestId("firecrawl-search-replacement:" + original.id);
      if (await tx.get("usage", replacementId))
        throw new ConflictError("Search replacement ID already in use");
      original.status = "unknown";
      original.replacementRequestId = replacementId;
      run.replacedSearchReservedMicros =
        (run.replacedSearchReservedMicros ?? 0) + original.maximumMicros;
      await tx.put("run", runId, run);
      await tx.put("usage", id, original);
      await tx.put("firecrawl-replaces", replacementId, original.id);
      await tx.emit("usage.search_replacement_authorized", {
        runId, requestId: id, replacementId, reservedMicros: original.maximumMicros,
      });
      return replacementId;
    });
  }
  /** After restart, never resend a request which may already have been billed. */
  async recover(groupId: number, now = Date.now()) {
    const pending = await this.store.transact(groupId, (tx) =>
      tx.list<UsageReservation>("usage"),
    );
    // Another API process may still be serving a long reasoning request.
    // Allow the provider, gateway and settlement grace periods before recovery.
    for (const item of pending.filter(
      (i) =>
        i.status === "reserved" &&
        now - Date.parse(i.createdAt) > workflowSocketTimeoutMs,
    ))
      await this.unknown(groupId, item.id);
  }
}

export function estimateFromTrial(
  trial: YpWorkflowRun,
  populationCount: number,
): YpWorkflowEstimate {
  if (
    trial.mode !== "trial" ||
    trial.reuse ||
    trial.status !== "completed" ||
    trial.inputCount < 1 ||
    hasBlockingReservations(trial)
  )
    throw new ConflictError("A completed and reconciled trial is required");
  const sampleMicros = trial.spentMicros + trial.reservedMicros;
  const expectedMicros = safeMicros(
    Math.ceil((sampleMicros * populationCount) / trial.inputCount),
  );
  const ids = trial.sample?.recordIds ?? [];
  const recordCosts = ids.map(
    (id) =>
      (trial.recordCosts?.[id] ?? 0) +
      (trial.reservedMicros
        ? trial.nodeIds.reduce(
            (sum, nodeId) =>
              sum +
              (trial.recordNodeCosts?.[fingerprint([nodeId, id])]
                ?.reservedMicros ?? 0),
            0,
          )
        : 0),
  );
  const attributed = recordCosts.reduce((sum, cost) => sum + cost, 0);
  const coverage = Math.min(1, trial.inputCount / populationCount);
  const attributedCostFraction = sampleMicros ? attributed / sampleMicros : 1;
  const overhead = ids.length
    ? Math.max(0, sampleMicros - attributed) / ids.length
    : 0;
  const costs = recordCosts.map((cost) => cost + overhead);
  const mean = sampleMicros / trial.inputCount;
  const variance =
    costs.length > 1
      ? costs.reduce((sum, cost) => sum + (cost - mean) ** 2, 0) /
        (costs.length - 1)
      : 0;
  const deviation = Math.sqrt(variance);
  const needsMoreEvidence =
    coverage < 1 &&
    (ids.length < 5 || attributedCostFraction < 0.95 || deviation > mean * 0.5);
  const recommendedSampleCount = Math.min(
    populationCount,
    20,
    Math.max(
      5,
      trial.inputCount,
      needsMoreEvidence ? trial.inputCount * 2 : trial.inputCount,
    ),
  );
  const upperMicros = safeMicros(
    Math.ceil(
      Math.max(expectedMicros * 2, (mean + deviation * 2) * populationCount),
    ),
  );
  return {
    fingerprint: trial.fingerprint,
    trialRunId: trial.id,
    sampleCount: trial.inputCount,
    populationCount,
    expectedMicros,
    upperMicros,
    evidence: {
      coverage,
      attributedCostFraction,
      minRecordMicros: Math.floor(costs.length ? Math.min(...costs) : mean),
      maxRecordMicros: Math.ceil(costs.length ? Math.max(...costs) : mean),
      standardDeviationMicros: Math.ceil(deviation),
      recommendedSampleCount,
      needsMoreEvidence,
    },
    ...(trial.nodeCosts
      ? {
          agents: trial.nodeIds.map((nodeId) => {
            const cost = trial.nodeCosts?.[nodeId];
            const sampleMicros =
              (cost?.spentMicros ?? 0) + (cost?.reservedMicros ?? 0);
            const expectedMicros = safeMicros(
              Math.ceil((sampleMicros * populationCount) / trial.inputCount),
            );
            return {
              nodeId,
              sampleMicros,
              expectedMicros,
              upperMicros: safeMicros(expectedMicros * 2),
            };
          }),
        }
      : {}),
    notes: [
      ...(trial.reservedMicros
        ? [
            "The estimate includes the full reservations for requests with unknown final charges.",
          ]
        : []),
      "Stratified sample by input length; web fanout and retries can vary.",
      ...(needsMoreEvidence
        ? [
            recommendedSampleCount > trial.inputCount
              ? `Run a larger trial of ${recommendedSampleCount} parent records before committing a large allowance.`
              : "Variation or unattributed costs remain high at the trial size limit. Inspect expensive records and use a smaller bulk allowance.",
          ]
        : []),
      ...(ids.length
        ? [
            `Observed parent-record cost range ${Math.floor(Math.min(...costs))}–${Math.ceil(Math.max(...costs))} microdollars; unattributed costs are spread evenly.`,
          ]
        : [
            "This older trial has no per-record cost attribution; variation cannot be measured.",
          ]),
      "The upper estimate is a conservative projection, not a statistical guarantee. The approved dollar cap is enforced separately.",
    ],
  };
}

/** Progress-based projection, never used to authorize spending. Work already
 * in flight may be included in observed averages, so this errs upward. */
export function remainingForecast(
  run: YpWorkflowRun,
): NonNullable<YpWorkflowRun["forecast"]> {
  let remaining = 0;
  if (!["completed", "cancelled", "failed"].includes(run.status)) {
    for (const nodeId of run.nodeIds) {
      const progress = run.nodeStates[nodeId];
      if (progress?.status === "completed") continue;
      const spent = run.nodeCosts?.[nodeId]?.spentMicros ?? 0;
      const baseline =
        run.estimate?.agents?.find((a) => a.nodeId === nodeId)
          ?.expectedMicros ?? 0;
      const observed = progress?.processed
        ? (spent * progress.total) / progress.processed
        : 0;
      remaining += Math.max(0, Math.max(baseline, observed) - spent);
    }
  }
  remaining = Math.ceil(Math.max(remaining, run.reservedMicros));
  const total = run.spentMicros + remaining;
  return {
    remainingMicros:
      total > Number.MAX_SAFE_INTEGER
        ? Number.MAX_SAFE_INTEGER - run.spentMicros
        : remaining,
    totalMicros: Math.min(Number.MAX_SAFE_INTEGER, total),
    exceedsAllowance: total > run.budgetMicros,
    basis:
      "Higher of trial projection and observed agent progress; includes outstanding reservations. Not a spending authorization.",
  };
}

/** Forecast only remaining work on an already-processed bulk population. The
 * evidence still comes from a fresh full trial, never a discounted reused trial. */
export function estimateRemainingStages(
  trial: YpWorkflowRun,
  population: number,
  reusedNodeIds: string[],
) {
  if (trial.reuse)
    throw new ConflictError(
      "A fresh complete trial is required for a bulk rerun estimate",
    );
  const remaining = trial.nodeIds.filter((id) => !reusedNodeIds.includes(id));
  if (!trial.nodeCosts)
    throw new ConflictError(
      "Per-agent trial costs are required to estimate a bulk rerun",
    );
  const evidence = structuredClone(trial);
  if (hasBlockingReservations(trial))
    throw new ConflictError("A completed and reconciled trial is required");
  evidence.nodeIds = remaining;
  evidence.nodeCosts = Object.fromEntries(
    remaining.map((id) => [
      id,
      trial.nodeCosts![id] ?? {
        spentMicros: 0,
        reservedMicros: 0,
        requests: 0,
      },
    ]),
  );
  evidence.spentMicros = Object.values(evidence.nodeCosts).reduce(
    (sum, cost) => sum + cost.spentMicros,
    0,
  );
  evidence.reservedMicros = Object.values(evidence.nodeCosts).reduce(
    (sum, cost) => sum + cost.reservedMicros,
    0,
  );
  evidence.followupTimeoutReservedMicros = evidence.reservedMicros;
  evidence.replacedSearchReservedMicros = 0;
  evidence.replacedModelReservedMicros = 0;
  evidence.recordCosts = Object.fromEntries(
    (trial.sample?.recordIds ?? []).map((recordId) => [
      recordId,
      remaining.reduce(
        (sum, nodeId) =>
          sum +
          (trial.recordNodeCosts?.[fingerprint([nodeId, recordId])]
            ?.spentMicros ?? 0),
        0,
      ),
    ]),
  );
  const estimate = estimateFromTrial(evidence, population);
  estimate.notes.unshift(
    `Incremental estimate for the same previously processed inputs. Reuses ${reusedNodeIds.join(", ")}; historical costs remain on the original run. Based on fresh full trial ${trial.id}.`,
  );
  return estimate;
}

export async function requireRun(
  tx: WorkflowTransaction,
  id: string,
): Promise<YpWorkflowRun> {
  const run = await tx.get<YpWorkflowRun>("run", id);
  if (!run) throw new NotFoundError("Run", id);
  return run;
}
