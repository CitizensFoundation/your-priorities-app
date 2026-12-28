import assert from "node:assert/strict";
import { builtinProcessingModels } from "../../modelCatalog.js";
import { manualKeyName } from "./environment.js";

const terra = "gpt-6.1-terra",
  sol = "gpt-6.2-sol",
  astra = "gpt-6.3-astra",
  legacyAstra = "gpt-6.2-astra",
  luna = "gpt-6-luna";
const research = {
  default: sol,
  plan: sol,
  rank: terra,
  extract: terra,
  compact: luna,
  followup: sol,
  synthesis: sol,
  review: astra,
};
export const idaho100Roles: Record<string, Record<string, string>> = {
  levels: { default: terra, review: sol },
  analyze: {
    default: sol,
    degrees: terra,
    evidence: terra,
    mandatory: sol,
    licenses: terra,
    barriers: terra,
    consistency: sol,
    readingLevel: luna,
  },
  desirable: { default: terra },
  licenses: research,
  education: research,
  rewrite: { default: astra, review: sol },
  compare: { default: sol, review: sol },
  "compare-license": { default: sol, review: sol },
};
export const idaho100Codex = { model: sol, effort: "high" as const };
export function idahoModelProfile(name = "mixed") {
  if (name !== "mixed" && name !== "mixed-6.2" && name !== "luna-max")
    throw new Error("Choose --profile luna-max, mixed or mixed-6.2");
  // Derive both variants from the complete role map, including conditional
  // review, follow-up and compaction calls. Never mutate a saved profile.
  const select = (model: string) =>
    name === "luna-max" ? luna :
    name === "mixed-6.2" && model === astra ? legacyAstra : model;
  const roles = Object.fromEntries(
    Object.entries(idaho100Roles).map(([node, assignments]) => [
      node,
      Object.fromEntries(Object.entries(assignments).map(([role, id]) => [role, select(id)])),
    ]),
  );
  const codex = name === "luna-max" ? { model: luna, effort: "max" as const } : { ...idaho100Codex };
  const effort = new Map<string, "high" | "xhigh" | "max">([
    [terra, "high"],
    [sol, "xhigh"],
    [astra, "xhigh"],
    [legacyAstra, "xhigh"],
    [luna, "max"],
  ]);
  const catalog = builtinProcessingModels("regular");
  const selected = new Set(Object.values(roles).flatMap(Object.values));
  const models = [...effort].filter(([id]) => selected.has(id)).map(([id, reasoningEffort]) => {
    const definition = catalog.find((item) => item.id === id);
    assert.ok(definition, `Missing seeded model ${id}`);
    return { ...definition, reasoningEffort, keyEnv: manualKeyName };
  });
  assert.equal(models.length, selected.size, "Missing reasoning effort for an Idaho model");
  const processing = models.find((model) => model.id === roles.analyze.default)!;
  return { name, codex, roles, models, processing };
}
export type IdahoModelProfile = ReturnType<typeof idahoModelProfile>;

/** Both standalone pilots and batches must substantiate the reported Codex model. */
export function verifyIdahoCodexUsage(
  profile: IdahoModelProfile,
  usage: { simulated: boolean; entries: { model: string }[] },
) {
  if (usage.simulated) return;
  assert.ok(usage.entries.length, "Missing live Codex usage for the requested profile");
  for (const entry of usage.entries)
    assert.equal(entry.model, profile.codex.model, "Codex usage does not match the requested profile");
}

// The December recovery scripts load this exact function and rely on the
// ordered, frozen 6.2 catalog for their run fingerprints.
export function idaho100Models() {
  return idahoModelProfile("mixed-6.2").models;
}

export function configureIdaho100Nodes(nodes: YpWorkflowNode[], profile: IdahoModelProfile) {
  for (const node of nodes) {
    if (profile.roles[node.id]) {
      node.models = { ...profile.roles[node.id] };
      // The gateway uses the selected model's catalog effort when the node has no override.
      delete node.reasoningEffort;
    }
    // Astra reserves its full output allowance before dispatch (over $2 for output alone).
    if (["licenses", "education"].includes(node.id))
      node.recordBudgetMicros = 8_000_000;
  }
}
