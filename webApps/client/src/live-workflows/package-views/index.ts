import { html, type TemplateResult } from "lit";
import "../yp-package-records.js";
import "./skills-first.js";

interface ViewContext {
  groupId: number;
  runs: YpWorkflowRun[];
  runId: string;
  view: YpPackageView;
  stage?: string;
}
// Only application-built Lit elements run in the authenticated browser.
const renderers = new Map<string, (context: ViewContext) => TemplateResult>([
  [
    "skills-first",
    (c) =>
      html`<yp-skills-first-records
        .groupId=${c.groupId}
        .runs=${c.runs}
        .runId=${c.runId}
        .view=${c.view}
        .stage=${c.stage}
      ></yp-skills-first-records>`,
  ],
]);
export function renderPackageView(
  context: Omit<ViewContext, "stage"> & { assets: YpWorkflowAsset[] },
) {
  const run = context.runs.find((r) => r.id === context.runId);
  // Match PackageRecords.withView. A deleted part makes the latest output
  // unavailable, even though its immutable checksum remains in run history.
  const latest = run?.nodeIds
    .slice()
    .reverse()
    .find((id) => context.view.stages.includes(id) && run.stageOutputs?.[id]);
  const parts = latest && run?.stageOutputs?.[latest]?.assets;
  const retained = new Set(context.assets.map((asset) => asset.id));
  const stage =
    parts && parts.length && parts.every((part) => retained.has(part.id))
      ? latest
      : undefined;
  const c = { ...context, stage };
  return (
    renderers.get(c.view.component)?.(c) ??
    html`<yp-package-records
      .groupId=${c.groupId}
      .runs=${c.runs}
      .runId=${c.runId}
      .view=${c.view}
      .stage=${c.stage}
    ></yp-package-records>`
  );
}
