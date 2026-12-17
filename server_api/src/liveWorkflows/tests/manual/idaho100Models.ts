import assert from "node:assert/strict";
import { builtinProcessingModels } from "../../modelCatalog.js";
import { manualKeyName } from "./environment.js";

const terra = "gpt-6.1-terra",
  sol = "gpt-6.2-sol",
  astra = "gpt-6.2-astra",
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
export function idaho100Models() {
  const effort = new Map<string, "high" | "xhigh" | "max">([
    [terra, "high"],
    [sol, "xhigh"],
    [astra, "xhigh"],
    [luna, "max"],
  ]);
  const catalog = builtinProcessingModels("regular");
  return [...effort].map(([id, reasoningEffort]) => {
    const definition = catalog.find((item) => item.id === id);
    assert.ok(definition, `Missing seeded model ${id}`);
    return { ...definition, reasoningEffort, keyEnv: manualKeyName };
  });
}
export function configureIdaho100Nodes(nodes: YpWorkflowNode[]) {
  for (const node of nodes) {
    if (idaho100Roles[node.id]) {
      node.models = { ...idaho100Roles[node.id] };
      // The gateway uses the selected model's catalog effort when the node has no override.
      delete node.reasoningEffort;
    }
    // Astra reserves its full output allowance before dispatch (over $2 for output alone).
    if (["licenses", "education"].includes(node.id))
      node.recordBudgetMicros = 8_000_000;
  }
}
