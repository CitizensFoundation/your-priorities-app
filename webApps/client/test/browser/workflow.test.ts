import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import i18next from "i18next";
import type { YpLiveWorkflow } from "../../src/live-workflows/yp-live-workflow.js";
import type { YpLiveWorkflowApproval, ApprovalDecision } from "../../src/live-workflows/yp-live-workflow-approval.js";
import type { YpLiveWorkflowRuns, RunCommand } from "../../src/live-workflows/yp-live-workflow-runs.js";
import type { YpLiveWorkflowMessage } from "../../src/live-workflows/yp-live-workflow-message.js";
import "../../src/live-workflows/yp-live-workflow.js";

const originalFetch = window.fetch;
const originalEvents = window.EventSource;
const originalApp = window.appGlobals;
const group = "/api/live-workflows/groups/4";
const streams: Stream[] = [];
const requests: { path: string; body: unknown; method: string; signal?: AbortSignal | null }[] = [];

class Stream {
  closed = false;
  onmessage?: (message: MessageEvent) => void;
  constructor(readonly url: string) { streams.push(this); }
  close() { this.closed = true; }
  message(seq: number, data: object, type = "session.event") {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ seq, data, type }) }));
  }
}

function snapshot(groupId = 4) {
  return {
    workspace: {
      groupId, graph: { nodes: [agent("node")], edges: [] }, revision: 1, operator: { userId: 7, generation: 1 },
      config: { packageId: `package-${groupId}`, budgetMicros: 10_000_000, trialBudgetMicros: 2_000_000,
        codexModel: "test", codexReasoningEffort: "medium", quotaBytes: 256 * 1024 ** 2 },
      activeRunId: null, spentMicros: 0, reservedMicros: 0, storedBytes: 1024, nextEvent: 1,
    },
    permissions: { operate: true, userId: 7, admin: false },
    runs: [], connectors: [], models: [], hosts: [],
    assets: [{ id: "items", name: "Items.csv", bytes: 1024, source: "upload", version: 1 }],
  } as unknown as YpWorkflowSnapshot;
}

function run(status: YpWorkflowStatus = "awaiting_approval"): YpWorkflowRun {
  return {
    id: "run-1", mode: "bulk", status, revision: 1, createdAt: "2026-10-01T10:00:00Z",
    inputCount: 11, spentMicros: 135, budgetMicros: 1_000_000, assetIds: ["items"],
    graph: { nodes: [{ id: "node", label: "Review" }], edges: [] }, nodeIds: ["node"],
    nodeStates: {}, reservedMicros: 0,
    estimate: { upperMicros: 1_000_001, expectedMicros: 800_000, notes: [] },
  } as unknown as YpWorkflowRun;
}

const answerRequest = (requestId: number) => ({
  requestId, method: "item/tool/requestUserInput",
  params: { questions: [{ id: "answer", question: "Which input?", options: [{ label: "Items" }] }] },
});
const json = (body: unknown, status = 200) => Response.json(body, { status });
let respond = (path: string, _method: string): Response | Promise<Response> => json(snapshot());

beforeEach(() => {
  streams.length = 0;
  requests.length = 0;
  respond = () => json(snapshot());
  window.EventSource = Stream as unknown as typeof EventSource;
  window.fetch = async (url, options) => {
    const path = String(url);
    if (!path.startsWith("/api/live-workflows/groups/")) return originalFetch(url, options);
    const method = options?.method ?? "GET";
    requests.push({ path, method, signal: options?.signal,
      body: options?.body ? JSON.parse(String(options.body)) : undefined });
    return respond(path, method);
  };
});

afterEach(() => {
  fixtureCleanup();
  window.fetch = originalFetch;
  window.EventSource = originalEvents;
  window.appGlobals = originalApp;
});

async function workflow() {
  const element = await fixture<YpLiveWorkflow>(html`<yp-live-workflow .groupId=${4}></yp-live-workflow>`);
  await waitUntil(() => Boolean(element.shadowRoot?.querySelector("yp-live-workflow-runs")));
  return element;
}

async function loadLanguage(locale: string) {
  const translation = i18next.createInstance();
  const messages = await (await originalFetch(`/locales/${locale}/translation.json`)).json();
  await translation.init({ lng: locale, resources: { [locale]: { translation: messages } } });
  window.appGlobals = { i18nTranslation: translation } as typeof window.appGlobals;
  document.dispatchEvent(new CustomEvent("yp-language-loaded", { detail: { language: locale } }));
}

it("keeps typed answers on a language change and isolates them between requests", async () => {
  const element = await fixture<YpLiveWorkflowApproval>(html`
    <yp-live-workflow-approval .disabled=${false} .approval=${answerRequest(1)}></yp-live-workflow-approval>`);
  const decisions: ApprovalDecision[] = [];
  element.addEventListener("workflow-decision", event => decisions.push((event as CustomEvent).detail));
  const input = () => element.shadowRoot!.querySelector("input")!;
  const send = () => element.shadowRoot!.querySelector("button")!;
  send().click();
  expect(decisions).to.have.length(0);
  input().value = "Items";
  await loadLanguage("is");
  await element.updateComplete;
  expect(send().textContent?.trim()).to.equal("Senda svör");
  expect(input().value).to.equal("Items");
  send().click();
  expect(decisions[0].response).to.deep.equal({ result: { answers: { answer: { answers: ["Items"] } } } });
  element.approval = answerRequest(2);
  await element.updateComplete;
  expect(input().value).to.equal("");
  element.disabled = true;
  await element.updateComplete;
  expect(send().disabled && input().disabled).to.equal(true);
});

it("keeps a trial count in progress through live snapshots and commits it on change", async () => {
  const element = await fixture<YpLiveWorkflowRuns>(html`
    <yp-live-workflow-runs .workspace=${snapshot().workspace} .operator=${true}
      .selectedAssets=${["items"]}></yp-live-workflow-runs>`);
  const commands: RunCommand[] = [];
  element.addEventListener("workflow-run", event => commands.push((event as CustomEvent).detail));
  const root = element.shadowRoot!;
  const count = root.querySelector<HTMLInputElement>('input[type="number"]')!;
  count.focus();
  for (const value of ["", "1", "12"]) {
    count.value = value;
    count.dispatchEvent(new InputEvent("input", { bubbles: true }));
    element.workspace = snapshot().workspace;
    element.runs = [run("completed")];
    await element.updateComplete;
    expect(root.activeElement).to.equal(count);
    expect(count.value).to.equal(value);
  }
  count.dispatchEvent(new Event("change"));
  await element.updateComplete;
  root.querySelector<HTMLButtonElement>(".toolbar button")!.click();
  expect(commands).to.deep.equal([{ type: "draft", options: { mode: "trial", sampleCount: 12 } }]);
  count.value = "42";
  count.dispatchEvent(new Event("change"));
  await element.updateComplete;
  expect(count.value).to.equal("20");
});

function agent(id: string, enabled = true): YpWorkflowNode {
  return { id, kind: "agent", enabled, label: id, models: {}, configuration: {}, position: { x: 0, y: 0 } };
}

function selectOption(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event("change"));
}

it("drops disabled targets without shifting the scope to a different agent", async () => {
  const workspace = snapshot().workspace;
  workspace.graph.nodes = [agent("first"), agent("target"), agent("last")];
  const element = await fixture<YpLiveWorkflowRuns>(html`
    <yp-live-workflow-runs .workspace=${workspace} .operator=${true}
      .selectedAssets=${["items"]}></yp-live-workflow-runs>`);
  const commands: RunCommand[] = [];
  element.addEventListener("workflow-run", event => commands.push((event as CustomEvent).detail));
  const scope = element.shadowRoot!.querySelector("select")!;
  selectOption(scope, "target");
  await element.updateComplete;
  element.draft = { ...run(), targetNodeId: "target" };
  element.workspace = { ...workspace, graph: { ...workspace.graph, nodes: [agent("target"), agent("last")] } };
  await element.updateComplete;
  expect(scope.value).to.equal("target");
  expect(commands).to.be.empty;
  element.workspace = { ...workspace, graph: { ...workspace.graph, nodes: [
    agent("target", false), agent("last"),
  ] } };
  await element.updateComplete;
  expect(scope.value).to.equal("");
  expect(commands).to.deep.equal([{ type: "close" }]);
  element.draft = undefined;
  element.workspace = workspace;
  await element.updateComplete;
  expect(scope.value).to.equal("");
  element.shadowRoot!.querySelector<HTMLButtonElement>(".toolbar button")!.click();
  expect(commands[1]).to.deep.equal({ type: "draft", options: { mode: "trial", sampleCount: 5 } });
});

it("requires a new restart agent when the old one disappears, keeping valid reuse and scope", async () => {
  const workspace = snapshot().workspace;
  workspace.graph.nodes = [agent("restart"), agent("target"), agent("alternative")];
  const previous = { ...run("completed"), stageOutputs: {} };
  const element = await fixture<YpLiveWorkflowRuns>(html`
    <yp-live-workflow-runs .workspace=${workspace} .operator=${true} .runs=${[previous]}
      .selectedAssets=${["items"]}></yp-live-workflow-runs>`);
  const commands: RunCommand[] = [];
  element.addEventListener("workflow-run", event => commands.push((event as CustomEvent).detail));
  const [scope, reuse, restart] = element.shadowRoot!.querySelectorAll("select");
  selectOption(scope, "target");
  selectOption(reuse, previous.id);
  await element.updateComplete;
  selectOption(restart, "restart");
  await element.updateComplete;
  commands.length = 0;
  element.draft = { ...run(), id: "estimate" };
  element.workspace = { ...workspace, graph: { ...workspace.graph, nodes: [agent("target"), agent("alternative")] } };
  await element.updateComplete;
  const estimate = element.shadowRoot!.querySelector<HTMLButtonElement>(".toolbar button:nth-child(2)")!;
  expect([scope.value, reuse.value, restart.value]).to.deep.equal(["target", previous.id, ""]);
  expect(estimate.disabled).to.equal(true);
  estimate.click();
  expect(commands).to.deep.equal([{ type: "close" }]);
  element.draft = undefined;
  selectOption(restart, "alternative");
  await element.updateComplete;
  estimate.click();
  expect(commands[1]).to.deep.equal({ type: "draft", options: {
    mode: "bulk", sampleCount: 11, targetNodeId: "target", reuse: { runId: previous.id, fromNodeId: "alternative" },
  } });
});

it("allows only a current operator to approve a valid, finite cap and resets it for another run", async () => {
  const element = await fixture<YpLiveWorkflowRuns>(html`
    <yp-live-workflow-runs .workspace=${snapshot().workspace} .draft=${run()}></yp-live-workflow-runs>`);
  const commands: RunCommand[] = [];
  element.addEventListener("workflow-run", event => commands.push((event as CustomEvent).detail));
  const cap = () => element.shadowRoot!.querySelector<HTMLInputElement>("[name=cap]")!;
  const button = () => element.shadowRoot!.querySelector<HTMLButtonElement>(".estimate button")!;
  expect(button().disabled).to.equal(true);
  expect(cap().value).to.equal("1.01");
  element.operator = true;
  await element.updateComplete;
  for (const value of ["", "-1", "0", "0.001", "1e50"]) {
    cap().value = value;
    button().click();
  }
  expect(commands).to.have.length(0);
  cap().value = "3.75";
  await loadLanguage("ar");
  await element.updateComplete;
  expect(button().textContent).to.include("الموافقة");
  expect(cap().value).to.equal("3.75");
  button().click();
  expect(commands[0]).to.deep.equal({ type: "start", run: element.draft, budgetMicros: 3_750_000 });
  element.draft = { ...run(), id: "different" };
  await element.updateComplete;
  expect(cap().value).to.equal("1.01");
  element.draft = { ...run(), estimate: undefined };
  await element.updateComplete;
  expect(button()).to.equal(null);
  expect(element.shadowRoot!.querySelector("[role=alert]")).to.exist;
});

it("preserves micro-dollar resume limits and requires a second action to cancel a run", async () => {
  const paused = run("paused");
  const element = await fixture<YpLiveWorkflowRuns>(html`
    <yp-live-workflow-runs .workspace=${snapshot().workspace} .operator=${true} .run=${paused}></yp-live-workflow-runs>`);
  const commands: RunCommand[] = [];
  element.addEventListener("workflow-run", event => commands.push((event as CustomEvent).detail));
  const form = element.shadowRoot!.querySelector<HTMLFormElement>(".resume")!;
  const [cap, node, record] = form.querySelectorAll("input");
  cap.value = "0.000134";
  form.requestSubmit();
  expect(commands).to.have.length(0);
  cap.value = "2.000123";
  node.value = "0.345";
  record.value = "0.000001";
  form.requestSubmit();
  expect(commands.shift()).to.deep.equal({ type: "resume", run: paused, budgetMicros: 2_000_123,
    nodeBudgets: { node: 345_000 }, nodeRecordBudgets: { node: 1 } });
  const button = (text: string) => [...element.shadowRoot!.querySelectorAll("button")]
    .find(item => item.textContent?.trim() === text)!;
  button("Cancel run").click();
  await element.updateComplete;
  expect(commands).to.have.length(0);
  button("Keep run").click();
  await element.updateComplete;
  expect(button("Confirm cancellation")).to.equal(undefined);
  button("Cancel run").click();
  await element.updateComplete;
  button("Confirm cancellation").click();
  expect(commands).to.deep.equal([{ type: "cancel", run: paused }]);
});

it("recovers from failed setup and shows translated setup guidance after a missing workflow", async () => {
  await loadLanguage("es");
  respond = () => json({ error: "Please retry" }, 503);
  const element = await fixture<YpLiveWorkflow>(html`<yp-live-workflow .groupId=${4}></yp-live-workflow>`);
  const root = element.shadowRoot!;
  await waitUntil(() => Boolean(root.querySelector("button")));
  expect(root.querySelector("button")!.textContent).to.equal("Volver a intentar");
  respond = path => path.endsWith("/access") ? json({ admin: false }) : json({ error: "Missing" }, 404);
  root.querySelector("button")!.click();
  await waitUntil(() => Boolean(root.querySelector("h2")));
  expect(root.textContent).to.include("Un administrador del grupo");
  expect(streams).to.have.length(0);
});

it("sends one approval per decision, preserves rejected requests and ignores stale buttons", async () => {
  let resolve!: (value: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  respond = path => path.endsWith("/session/approval") ? pending : json(snapshot());
  const element = await workflow();
  const stream = streams[0];
  const root = element.shadowRoot!;
  const approve = () => root.querySelector<YpLiveWorkflowApproval>("yp-live-workflow-approval");
  const data = { eventType: "approval.requested", payload: { requestId: "id", params: { action: "save" } } };
  stream.message(1, data);
  stream.message(2, data);
  await element.updateComplete;
  expect(root.querySelectorAll("yp-live-workflow-approval")).to.have.length(1);
  const [accept, reject] = approve()!.shadowRoot!.querySelectorAll("button");
  accept.click();
  accept.click();
  const posts = () => requests.filter(item => item.method === "POST");
  expect(posts()).to.have.length(1);
  expect(posts()[0].body).to.deep.equal({ requestId: "id", result: { decision: "accept" } });
  resolve(json({ error: "Try the approval again" }, 503));
  await waitUntil(() => Boolean(root.querySelector("[role=alert]")) && !reject.disabled);
  expect(root.textContent).to.include("Try the approval again");
  respond = path => path.endsWith("/session/approval") ? json({ ok: true }) : json(snapshot());
  reject.click();
  await waitUntil(() => !approve());
  expect(posts()[1].body).to.deep.equal({
    requestId: "id", error: { code: -32000, message: "Declined by the operator" },
  });
  stream.message(3, data);
  await element.updateComplete;
  const stale = approve()!.shadowRoot!.querySelector("button")!;
  stream.message(4, {}, "operator.changed");
  stale.click();
  expect(posts()).to.have.length(2);
});

for (const snapshotBehind of [false, true]) {
  it(`keeps the new session's approval when operator reconciliation ${snapshotBehind ? "lags" : "includes"} the request`, async () => {
    const current = snapshot();
    current.workspace.sessionId = "old";
    respond = path => path.endsWith("/session/approval") ? json({ ok: true }) : json(current);
    const element = await workflow();
    const root = element.shadowRoot!;
    const update = () => root.querySelector("yp-live-workflow-assistant-settings")!
      .dispatchEvent(new CustomEvent("workflow-updated"));
    const approvals = () => root.querySelectorAll<YpLiveWorkflowApproval>("yp-live-workflow-approval");
    const request = (sessionId: string) => ({
      sessionId, eventType: "approval.requested", payload: { requestId: 1, params: { action: sessionId } },
    });
    const stream = streams[0];
    stream.message(1, request("old"));
    await element.updateComplete;
    const stale = approvals()[0].shadowRoot!.querySelector("button")!;
    stream.message(2, { userId: 7 }, "operator.changed");
    current.workspace.operator = { userId: 7, generation: 2 };
    current.workspace.nextEvent = 2;
    current.workspace.sessionId = null;
    if (snapshotBehind) update();
    stream.message(3, request("new"));
    stale.click();
    const posts = () => requests.filter(item => item.method === "POST");
    expect(posts()).to.have.length(0);
    if (snapshotBehind) {
      await waitUntil(() => root.querySelector<YpLiveWorkflowRuns>("yp-live-workflow-runs")!
        .workspace.operator?.generation === 2);
      expect([...approvals()].every(item => item.disabled)).to.equal(true);
    }
    current.workspace.sessionId = "new";
    current.workspace.nextEvent = 3;
    update();
    await waitUntil(() => root.querySelector<YpLiveWorkflowRuns>("yp-live-workflow-runs")!
      .workspace.sessionId === "new");
    expect(approvals()).to.have.length(1);
    stream.message(4, request("new"));
    stream.message(5, { sessionId: "old", eventType: "approval.resolved", payload: { requestId: 1 } });
    await element.updateComplete;
    expect(approvals()).to.have.length(1);
    expect(approvals()[0].approval?.params.action).to.equal("new");
    approvals()[0].shadowRoot!.querySelector("button")!.click();
    await waitUntil(() => !approvals().length);
    expect(posts().map(item => item.body)).to.deep.equal([{ requestId: 1, result: { decision: "accept" } }]);
  });
}

it("shows each slow snapshot while workflow events keep arriving and batches the next refresh", async () => {
  const element = await workflow();
  const root = element.shadowRoot!;
  const runs = () => root.querySelector<YpLiveWorkflowRuns>("yp-live-workflow-runs")!;
  const update = () => root.querySelector("yp-live-workflow-assistant-settings")!
    .dispatchEvent(new CustomEvent("workflow-updated"));
  const replies: Array<(response: Response) => void> = [];
  respond = () => new Promise(resolve => { replies.push(resolve); });
  const finish = async (index: number, status: YpWorkflowStatus) => {
    const current = snapshot();
    current.workspace.revision = index + 2;
    current.workspace.activeRunId = "run-1";
    current.runs = [run(status)];
    replies[index](json(current));
    await new Promise(done => setTimeout(done, 0));
    await element.updateComplete;
    expect(runs().run?.status).to.equal(status);
  };

  update();
  streams[0].message(1, {}, "run.updated");
  // Hold the snapshot beyond the stream refresh interval.
  await new Promise(done => setTimeout(done, 800));
  update();
  update();
  await finish(0, "running");
  expect(replies).to.have.length(2);
  update();
  update();
  await finish(1, "paused");
  expect(replies).to.have.length(3);
  await finish(2, "running");
  expect(replies).to.have.length(3);
});

it("shows a confirmed pause and its reserved allowance before a slow live refresh finishes", async () => {
  const initial = snapshot();
  initial.workspace.activeRunId = "run-1";
  initial.runs = [run("running")];
  respond = () => json(initial);
  const element = await workflow();
  const root = element.shadowRoot!;
  const runs = root.querySelector<YpLiveWorkflowRuns>("yp-live-workflow-runs")!;
  const paused = structuredClone(initial);
  paused.workspace.nextEvent++;
  paused.runs = [{ ...run("paused"), reservedMicros: 75, pauseUnconfirmed: false }];
  let release!: (response: Response) => void;
  let stopping = false;
  respond = (path, method) => {
    if (method === "POST" && path === group + "/runs/run-1/pause") {
      stopping = true;
      return json({});
    }
    return stopping ? json(paused) : new Promise(resolve => { release = resolve; });
  };

  root.querySelector("yp-live-workflow-assistant-settings")!.dispatchEvent(new CustomEvent("workflow-updated"));
  await waitUntil(() => Boolean(release));
  const pause = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "pause")!;
  pause.click();
  await waitUntil(() => runs.run?.status === "paused" && !runs.busy);
  release(json(initial));
  await new Promise(done => setTimeout(done, 0));
  await element.updateComplete;
  expect(runs.run?.status).to.equal("paused");
  const form = runs.shadowRoot!.querySelector<HTMLFormElement>(".allowance")!;
  const cap = form.querySelector<HTMLInputElement>('[name="cap"]')!;
  expect(cap.min).to.equal("0.00021");
  cap.value = "0.000209";
  form.requestSubmit();
  expect(requests.filter(request => request.method === "POST").map(request => request.path))
    .to.deep.equal([group + "/runs/run-1/pause"]);
});

it("invalidates the previous operator's snapshot and drops queued work on a workspace change", async () => {
  const element = await workflow();
  const root = element.shadowRoot!;
  const runs = () => root.querySelector<YpLiveWorkflowRuns>("yp-live-workflow-runs")!;
  const update = () => root.querySelector("yp-live-workflow-assistant-settings")!
    .dispatchEvent(new CustomEvent("workflow-updated"));
  const replies: Array<(response: Response) => void> = [];
  respond = path => path === group ? new Promise(resolve => { replies.push(resolve); }) : json(snapshot(5));
  update();
  streams[0].message(1, {}, "operator.changed");
  update();
  const stale = snapshot();
  stale.workspace.revision = 99;
  replies[0](json(stale));
  await waitUntil(() => replies.length === 2);
  expect(runs().operator).to.equal(false);
  expect(runs().workspace.revision).to.equal(1);
  update();
  element.groupId = 5;
  await waitUntil(() => runs()?.workspace.groupId === 5);
  replies[1](json(stale));
  await new Promise(done => setTimeout(done, 0));
  expect(runs().workspace.groupId).to.equal(5);
  expect(requests.filter(req => req.path === group)).to.have.length(3);
  expect(requests.filter(req => req.path.endsWith("/5"))).to.have.length(1);
});

it("clears data and closes the stream on group, account and connection changes", async () => {
  const element = await workflow();
  const root = element.shadowRoot!;
  expect(root.textContent).to.include("package-4");
  let resolve!: (value: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  respond = path => path.endsWith("/5") ? pending : json(snapshot(6));
  element.groupId = 5;
  await element.updateComplete;
  expect(streams[0].closed).to.equal(true);
  expect(root.textContent).not.to.include("package-4");
  const previous = requests.at(-1)!;
  element.groupId = 6;
  await waitUntil(() => root.textContent!.includes("package-6"));
  expect(previous.signal?.aborted).to.equal(true);
  resolve(json(snapshot(5)));
  streams[0].message(10, { text: "Previous group" }, "chat.user");
  await new Promise(done => setTimeout(done, 0));
  expect(root.textContent).to.include("package-6");
  expect(root.querySelector("yp-live-workflow-message")).to.equal(null);
  document.dispatchEvent(new CustomEvent("yp-logged-in", { detail: { id: 8 } }));
  await waitUntil(() => streams.length === 3);
  expect(streams[1].closed).to.equal(true);
  const parent = element.parentElement!;
  element.remove();
  expect(streams[2].closed).to.equal(true);
  parent.append(element);
  await waitUntil(() => streams.length === 4);
  expect(streams[3].url).to.equal("/api/live-workflows/groups/6/stream?after=0");
});

it("invalidates estimates and pending trial starts when a graph update disables the selected agent", async () => {
  const current = snapshot();
  current.workspace.graph.nodes.push(agent("backup"));
  const draft = { ...run(), targetNodeId: "node" };
  let finishTrial: ((response: Response) => void) | undefined;
  respond = path => {
    if (path.endsWith("/runs")) {
      if (current.workspace.revision === 1) return json(draft);
      return new Promise(resolve => { finishTrial = resolve; });
    }
    return json(current);
  };
  const element = await workflow();
  const root = element.shadowRoot!;
  const controls = root.querySelector<YpLiveWorkflowRuns>("yp-live-workflow-runs")!;
  const update = () => root.querySelector("yp-live-workflow-assistant-settings")!
    .dispatchEvent(new CustomEvent("workflow-updated"));
  const scope = controls.shadowRoot!.querySelector("select")!;
  const [trial, estimate] = controls.shadowRoot!.querySelectorAll<HTMLButtonElement>(".toolbar button");
  root.querySelectorAll<HTMLButtonElement>(".tabs button")[1].click();
  await element.updateComplete;
  root.querySelector<HTMLInputElement>('input[aria-label="Select Items.csv"]')!.click();
  await element.updateComplete;
  selectOption(scope, "node");
  await controls.updateComplete;
  estimate.click();
  await waitUntil(() => Boolean(controls.draft) && !controls.busy);
  expect(controls.shadowRoot!.querySelector(".estimate")).to.exist;
  current.workspace.graph.nodes[0].enabled = false;
  current.workspace.revision++;
  update();
  await waitUntil(() => controls.workspace.revision === 2);
  await controls.updateComplete;
  expect(controls.shadowRoot!.querySelector(".estimate")).to.be.null;
  expect(scope.value).to.equal("");
  selectOption(scope, "backup");
  await controls.updateComplete;
  trial.click();
  await waitUntil(() => Boolean(finishTrial));
  current.workspace.graph.nodes[1].enabled = false;
  current.workspace.revision++;
  update();
  await waitUntil(() => controls.workspace.revision === 3);
  finishTrial!(json({ ...draft, id: "trial", mode: "trial", revision: 2, targetNodeId: "backup" }));
  await waitUntil(() => !controls.busy);
  expect(scope.value).to.equal("");
  expect(trial.disabled && estimate.disabled).to.be.true;
  expect(requests.filter(row => row.path.endsWith("/start"))).to.be.empty;
  expect(requests.filter(row => row.path.endsWith("/runs")).map(row => row.body)).to.deep.equal([
    { assetIds: ["items"], mode: "bulk", sampleCount: 5, targetNodeId: "node" },
    { assetIds: ["items"], mode: "trial", sampleCount: 5, targetNodeId: "backup" },
  ]);
});

it("retains the exact spending limit after a failed start and sends only the confirmed request", async () => {
  const current = snapshot();
  const draft = run();
  let fail = true;
  respond = path => {
    if (path.endsWith("/runs")) return json(draft);
    if (path.endsWith("/start")) return fail ? json({ error: "Please check limit" }, 409) : json({ ok: true });
    return json(current);
  };
  const element = await workflow();
  const root = element.shadowRoot!;
  const runs = root.querySelector<YpLiveWorkflowRuns>("yp-live-workflow-runs")!;
  root.querySelectorAll<HTMLButtonElement>(".tabs button")[1].click();
  await element.updateComplete;
  const download = root.querySelector<HTMLAnchorElement>("a[download]")!;
  expect(download.pathname).to.equal(group + "/assets/items");
  expect(download.getAttribute("aria-label")).to.equal("Download Items.csv");
  root.querySelector<HTMLInputElement>('input[aria-label="Select Items.csv"]')!.click();
  await element.updateComplete;
  const controls = runs.shadowRoot!;
  const estimate = [...controls.querySelectorAll("button")].find(button => button.textContent?.includes("Estimate"))!;
  estimate.click();
  const submit = () => controls.querySelector<HTMLButtonElement>(".estimate button");
  await waitUntil(() => Boolean(submit()) && !submit()!.disabled);
  expect(requests.find(item => item.path.endsWith("/runs"))?.body)
    .to.deep.equal({ assetIds: ["items"], mode: "bulk", sampleCount: 5 });
  const cap = controls.querySelector<HTMLInputElement>(".estimate input")!;
  cap.value = "1.26";
  submit()!.click();
  submit()!.click();
  await waitUntil(() => root.textContent!.includes("Please check limit"));
  const starts = () => requests.filter(item => item.path.endsWith("/start"));
  expect(starts()).to.have.length(1);
  expect(starts()[0].body).to.deep.equal({ budgetMicros: 1_260_000 });
  expect(cap.value).to.equal("1.26");
  fail = false;
  submit()!.click();
  await waitUntil(() => !submit());
  expect(starts()).to.have.length(2);
  expect(starts()[1].body).to.deep.equal(starts()[0].body);
});

it("renders formatted Markdown and relative downloads while stripping untrusted media and unsafe links", async () => {
  const text = [
    "**Summary** [CSV](/api/live-workflows/groups/4/assets/items) [Source](https://example.org)",
    "<img src='/unexpected.png' alt='img'> <iframe></iframe>",
    '<a href="//example.org">Protocol relative</a> <a href="data:text/plain,test">Embedded</a>',
  ].join("\n\n");
  const message = await fixture<YpLiveWorkflowMessage>(html`
    <yp-live-workflow-message .text=${text}></yp-live-workflow-message>`);
  const root = message.shadowRoot!;
  expect(root.querySelector(".markdown strong")?.textContent).to.equal("Summary");
  const links = [...root.querySelectorAll<HTMLAnchorElement>(".markdown a[href]")];
  expect(links.map(link => link.getAttribute("href"))).to.deep.equal([group + "/assets/items", "https://example.org"]);
  for (const link of links) {
    expect(link.target).to.equal("_blank");
    expect(link.rel).to.equal("noopener noreferrer");
  }
  expect(root.querySelector(".markdown img, iframe")).to.equal(null);
  message.messageRole = "user";
  await message.updateComplete;
  expect(root.querySelector(".bubble a")).to.equal(null);
  expect(root.querySelector(".bubble")!.textContent).to.include("**Summary**");
});
