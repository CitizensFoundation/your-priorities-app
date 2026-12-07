import { SecretBox } from "./secrets.js";
import type { WorkflowStore } from "./store.js";

const pageSize = 64;

// Each page holds the workspace lock only while reading and updating that page.
export async function rotateWorkflowSecrets(store: WorkflowStore, box: SecretBox) {
  if (box.writeFormat !== "v1") throw new Error("Enable YP_LIVE_WORKFLOW_ENCRYPTION_FORMAT=v1 before rotating credentials");
  let rotated = 0;
  for (const group of await store.groups()) {
    for (const kind of ["account", "connector", "run-connector"] as const) {
      let after = "";
      for (;;) {
        const result = await store.transact(group, async (tx) => {
          const page = await tx.credentials(kind, after, pageSize);
          let count = 0;
          for (const row of page) {
            const context = `${kind === "account" ? "account" : "connector"}:${row.owner}:${row.credentialId}`;
            const sealed = box.rewrap(row.ciphertext, context);
            if (sealed !== row.ciphertext) {
              await tx.updateCredential(kind, row.id, sealed);
              count++;
            }
          }
          return { count, next: page.length === pageSize ? page[page.length - 1].id : undefined };
        });
        rotated += result.count;
        if (result.next === undefined) break;
        after = result.next;
      }
    }
  }
  return rotated;
}
