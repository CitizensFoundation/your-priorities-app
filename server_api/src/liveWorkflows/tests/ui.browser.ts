import { test, expect, type Page, type Request } from "@playwright/test";
import { expectedIdahoResultFields } from "./manual/interactiveBrowserIdaho.js";
import { workflowCommandTimeoutMs, workflowPreparationTimeoutMs } from "../runner/modelLimits.js";

// Let a delayed response handler and Lit's update finish before checking the UI.
async function finishResponse(page: Page, request: Request) {
  await page.waitForEvent("requestfinished", (item) => item === request);
  await page.evaluate(() => new Promise<void>((resolve) => {
    const frame = Reflect.get(globalThis, "requestAnimationFrame");
    frame(() => frame(() => resolve()));
  }));
}

test("Firecrawl usage keeps unknown credits visible and account balances admin-only", async ({
  page,
  request,
}) => {
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    snapshot.connectors = [
      {
        id: "firecrawl",
        kind: "firecrawl",
        label: "Research web",
        resourceId: "web",
        writeEnabled: false,
        settings: { creditMicros: 1000, maxCreditsPerRequest: 5 },
      },
    ];
    await route.fulfill({ response, json: snapshot });
  });
  const usage: YpWorkflowUsage = {
    id: "first",
    runId: "first-run",
    nodeId: "licenses",
    description: "firecrawl:search",
    status: "settled",
    actualMicros: 2000,
    maximumMicros: 5000,
    creditUsage: {
      provider: "firecrawl",
      bindingId: "firecrawl",
      operation: "search",
      creditMicros: 1000,
      maximumCredits: 5,
      actualCredits: 2,
    },
  };
  await page.route("**/api/live-workflows/groups/1/usage", (route) =>
    route.fulfill({
      json: [
        usage,
        {
          ...usage,
          id: "pending",
          status: "unknown",
          actualMicros: undefined,
          creditUsage: { ...usage.creditUsage, actualCredits: undefined },
        },
        { ...usage, id: "legacy", creditUsage: undefined },
      ],
    }),
  );
  let calls = 0;
  await page.route("**/connectors/firecrawl/credits", (route) => {
    calls++;
    return route.fulfill(
      calls === 1
        ? {
            status: 502,
            json: { error: "Account balance temporarily unavailable" },
          }
        : {
            json: {
              remainingCredits: 0,
              planCredits: 100000,
              billingPeriodStart: null,
              billingPeriodEnd: null,
              checkedAt: "2026-10-15T00:00:00Z",
            },
          },
    );
  });
  await page.reload();
  await page.getByRole("button", { name: "Usage", exact: true }).click();
  const panel = page.getByRole("region", { name: "Firecrawl usage" });
  await expect(panel).toContainText(
    "2 credits used · 5 credits reserved · 1 unresolved requests",
  );
  await expect(panel).toContainText("1 older requests lack credit tracking");
  await panel.getByRole("button", { name: "Refresh account credits" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Account balance temporarily unavailable",
  );
  await expect(panel).not.toContainText("account credits remaining");
  expect(calls).toBe(1);
  await panel.getByRole("button", { name: "Refresh account credits" }).click();
  await expect(panel).toContainText(
    "0 account credits remaining · 100,000 plan credits",
  );
  expect(calls).toBe(2);
  await request.post("/__fixture/member");
  await page.reload();
  await page.getByRole("button", { name: "Usage", exact: true }).click();
  await expect(panel).toContainText("2 credits used");
  await expect(
    panel.getByRole("button", { name: "Refresh account credits" }),
  ).toHaveCount(0);
  await expect(panel).not.toContainText("account credits remaining");
  expect(calls).toBe(2);
});
test.beforeEach(async ({ request, page, baseURL }) => {
  await request.post("/__fixture/reset");
  // The fixture suite may contact only the local server, never an account or provider.
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === new URL(baseURL!).origin
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Results", exact: true }),
  ).toBeVisible();
});
test("package results and spending default to the same newest run regardless of list order", async ({page}) => {
  await page.route("**/api/live-workflows/groups/1", async route => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    snapshot.workspace.activeRunId = null;
    const [old, recent] = snapshot.runs;
    old.createdAt = "2026-01-01T00:00:00Z";
    old.status = "completed";
    recent.createdAt = "2026-03-01T00:00:00Z";
    recent.budgetMicros = 9_000_000;
    recent.spentMicros = 3_000_000;
    await route.fulfill({response,json:snapshot});
  });
  await page.reload();
  await page.getByRole("button", {name:"Job Requirements",exact:true}).click();
  await expect(page.getByLabel("Analysis run")).toHaveValue("77777777-7777-4777-8777-777777777777");
  await expect(page.locator(".header .cost")).toContainText("Selected run cap $9.00");
  await expect(page.locator(".header .cost")).toContainText("$3.00 spent");
  await page.getByLabel("Analysis run").selectOption({index:0});
  await expect(page.locator(".header .cost")).toContainText("Selected run cap $5.00");
});

test("a historical renderer uses its own filters and recovers from a rejected search", async ({
  page,
}) => {
  let search = "";
  let missingPart = false;
  let stageStamp = "initial";
  const record = () => ({
    recordId: "job", recordType: "job", parentRecordId: null, identity: "job",
    data: {name: "Title " + stageStamp},
  });
  const detailOffsets: number[] = [];
  const recordView = {
    component: "generic",
    label: "Archived records",
    version: 1,
    compatibleVersions: [],
    stages: ["analyze"],
    recordType: "job",
    identity: "id",
    children: [],
    fields: [{ key: "name", path: "name", label: "Name" }],
    filters: ["name"],
    sorts: ["name"],
  };
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    snapshot.runs[1].sourceHash = "archive";
    const part = snapshot.assets[0];
    const second = { ...part, id: "second-part" };
    if (!missingPart) snapshot.assets.push(second);
    for (const run of snapshot.runs) {
      run.stageOutputs = {
        analyze: {
          sourceHash: run.sourceHash,
          originRunId: run.id,
          checksum: "unchanged",
          fingerprint: "fixture",
          assets: [part, second],
        },
      };
    }
    snapshot.packageViewsBySource!.archive = recordView;
    // This run has neither a compatible view nor an eligible renderer.
    snapshot.runs.push({
      ...snapshot.runs[1],
      id: "missing",
      sourceHash: "missing",
    });
    await route.fulfill({ response, json: snapshot });
  });
  await page.route("**/runs/*/records?*", async (route) => {
    search = new URL(route.request().url()).searchParams.get("search") ?? "";
    if (search)
      await route.fulfill({ status: 400, json: { error: "Rejected query" } });
    else
      await route.fulfill({
        json: {
          view: recordView,
          stage: "analyze",
          stageStamp,
          rows: [record()],
          total: 1,
          facets: [],
        },
      });
  });
  await page.reload();
  await page
    .getByRole("button", { name: "Job Requirements", exact: true })
    .click();
  const select = page.getByLabel("Analysis run");
  await expect(select.locator("option")).toHaveCount(2);
  await select.selectOption({ index: 1 });
  await expect(
    page.getByRole("button", { name: "Archived records", exact: true }),
  ).toBeVisible();
  const input = page.getByRole("searchbox");
  await expect(input).toHaveAttribute("maxlength", "200");
  await input.fill("x".repeat(201));
  await input.press("Enter");
  await expect(
    page.getByRole("button", { name: "Reset search and filters" }),
  ).toBeVisible();
  expect(search).toHaveLength(200);
  await page.getByRole("button", { name: "Reset search and filters" }).click();
  await expect(input).toHaveValue("");
  expect(search).toEqual("");
  await page.route("**/runs/*/records/job?*", async route => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset"));
    detailOffsets.push(offset);
    await route.fulfill({json: {
      record: record(), stageStamp, more: !offset,
      related: [{
        ...record(), recordId: "evidence-" + offset,
        data: {name: "Evidence " + stageStamp + " " + offset},
      }],
    }});
  });
  await page.getByRole("button", {name:"Title initial"}).click();
  const panel = page.getByRole("region", {name:"Record detail"});
  await expect(panel).toContainText("Evidence initial 0");
  // The list and workspace snapshot have not refreshed yet.
  stageStamp = "replacement";
  const next = page.getByRole("button", {name:"More evidence"});
  await next.click();
  await expect(page.getByRole("button", {name:"Title replacement"})).toBeVisible();
  await expect(panel).toContainText("Evidence replacement 0");
  await expect(panel).not.toContainText(/initial|replacement 1/);
  expect(detailOffsets).toEqual([0, 1, 0]);
  await next.click();
  await expect(panel).toContainText("Evidence replacement 1");
  await expect(panel).toContainText("Evidence replacement 0");
  // A change before the first detail page needs the same protection.
  stageStamp = "third";
  await page.getByRole("button", {name:"Title replacement"}).click();
  await expect(panel).toContainText("Evidence third 0");
  await expect(panel).not.toContainText("replacement");
  expect(detailOffsets).toEqual([0, 1, 0, 1, 0, 0]);
  const refreshAssets = async (missing: boolean) => {
    missingPart = missing;
    await page.locator("yp-live-workflow").evaluate((element) =>
      (element as unknown as { refresh(): Promise<void> }).refresh(),
    );
  };
  const unavailable = page.getByText(/No completed stage data/);
  await refreshAssets(true);
  await expect(unavailable).toBeVisible();
  await expect(input).toHaveCount(0);
  await refreshAssets(false);
  await expect(input).toBeVisible();
  await page.route("**/analyzer/view?*", route =>
    route.fulfill({ contentType: "text/html", body: "<p>Rendered</p>" }),
  );
  await select.selectOption({ index: 0 });
  const analyzer = page.locator("yp-skills-first-records iframe");
  await expect(analyzer).toHaveCount(1);
  await refreshAssets(true);
  await expect(unavailable).toBeVisible();
  await expect(analyzer).toHaveCount(0);
  await expect(page.getByRole("link", {name: /Open full page/})).toHaveCount(0);
});

test("assistant controls discover capabilities, save independently, and persist after reload", async ({
  page,
  request,
}) => {
  const controls = page.locator("yp-live-workflow-assistant-settings");
  const settings = controls.getByRole("button", {
    name: "Assistant settings",
    exact: true,
  });
  const model = controls.getByRole("combobox", {
    name: "Assistant model",
    exact: true,
  });
  const effort = controls.getByRole("combobox", {
    name: "Reasoning effort",
    exact: true,
  });
  const speed = controls.getByRole("combobox", {
    name: "Response speed",
    exact: true,
  });
  await expect(controls.getByRole("dialog")).toBeHidden();
  await expect(settings).toContainText("test-codex · max");
  expect((await controls.boundingBox())!.height).toBeLessThan(44);
  await page
    .getByRole("textbox", {
      name: "Message Skills First Assistant",
      exact: true,
    })
    .fill("Keep this message while I choose a model.");
  await settings.click();
  await expect(model).toHaveValue("test-codex");
  await expect(effort).toHaveValue("max");
  await expect(speed).toHaveValue("regular");
  expect(
    await speed
      .locator("option")
      .evaluateAll((options) => options.map((option) => option.value)),
  ).toEqual(["regular", "fast"]);
  await controls
    .getByRole("button", { name: "Load models", exact: true })
    .click();
  await expect(controls.locator("datalist option")).toHaveCount(2);
  await model.fill("fixture-codex");
  await expect(controls.getByRole("alert")).toContainText(
    "Choose a reasoning effort",
  );
  await expect(page.locator(".composer button.primary")).toBeDisabled();
  await effort.selectOption("high");
  await expect(effort.locator("option")).toHaveCount(2);
  await speed.selectOption("fast");
  const before = (await (await request.get("/__fixture")).json()).snapshot;
  await controls
    .getByRole("button", { name: "Apply to next turn", exact: true })
    .click();
  await expect(controls.getByRole("status")).toContainText(
    "Saved for the next turn",
  );
  await expect(controls.getByRole("dialog")).toBeHidden();
  await expect(settings).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("textbox", {
      name: "Message Skills First Assistant",
      exact: true,
    }),
  ).toHaveValue("Keep this message while I choose a model.");
  const after = await (await request.get("/__fixture")).json();
  const saved = after.requests.find((r: { url: string }) =>
    r.url.endsWith("/assistant-settings"),
  );
  expect(saved.body).toEqual({
    settings: {
      model: "fixture-codex",
      reasoningEffort: "high",
      serviceTier: "fast",
    },
    expected: {
      model: "test-codex",
      reasoningEffort: "max",
      serviceTier: "regular",
    },
  });
  expect(after.snapshot.workspace.revision).toBe(before.workspace.revision);
  expect(after.snapshot.workspace.graph).toEqual(before.workspace.graph);
  expect(after.snapshot.runs).toEqual(before.runs);
  await page.reload();
  await expect(controls.getByRole("dialog")).toBeHidden();
  await settings.click();
  await expect(model).toHaveValue("fixture-codex");
  await expect(effort).toHaveValue("high");
  await expect(speed).toHaveValue("fast");
  await controls
    .getByRole("button", { name: "Close assistant settings", exact: true })
    .click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const admin = page.locator("yp-live-workflow-admin");
  await expect(
    admin.getByRole("combobox", { name: "Codex model", exact: true }),
  ).toHaveValue("fixture-codex");
  await expect(
    admin.getByRole("combobox", {
      name: "Codex reasoning effort",
      exact: true,
    }),
  ).toHaveValue("high");
  await expect(
    admin.getByRole("combobox", { name: "Codex response speed", exact: true }),
  ).toHaveValue("fast");
  // An admin form opened before a chat-side change must not overwrite it.
  await settings.click();
  await model.fill("test-codex");
  await controls
    .getByRole("button", { name: "Apply to next turn", exact: true })
    .click();
  await expect(controls.getByRole("status")).toContainText(
    "Saved for the next turn",
  );
  await admin
    .getByRole("button", { name: "Save workflow settings", exact: true })
    .click();
  await expect(admin.getByRole("alert")).toContainText(
    "Assistant settings changed",
  );
  await admin
    .getByRole("button", { name: "Reload saved settings", exact: true })
    .click();
  await expect(
    admin.getByRole("combobox", { name: "Codex model", exact: true }),
  ).toHaveValue("test-codex");
});
test("model reconciliation explains original and replacement charge-only outcomes", async ({ page }) => {
  const receipt = {
    runId: "first-run",
    nodeId: "analyze",
    description: "Model test",
    status: "unknown",
    maximumMicros: 1000,
  };
  await page.route("**/api/live-workflows/groups/1/usage", (route) =>
    route.fulfill({
      json: [
        { ...receipt, id: "ordinary" },
        { ...receipt, id: "authorized", replacementRequestId: "not-started" },
        { ...receipt, id: "original", replacementRequestId: "dispatched" },
        { ...receipt, id: "dispatched", replacesRequestId: "original" },
      ],
    }),
  );
  await page.getByRole("button", { name: "Usage", exact: true }).click();
  const open = async (id: string) => {
    const row = page.locator(".requests tr").filter({ has: page.getByText(id, { exact: true }) });
    await row.getByText("Reconcile", { exact: true }).click();
    return row;
  };
  const ordinary = await open("ordinary");
  await expect(ordinary).toContainText("permanently blocks replay and replacement");
  const result = ordinary.getByRole("textbox", { name: "Verified result (JSON)" });
  await expect(result).toHaveValue("");
  await expect(result).toHaveJSProperty("required", true);
  await expect(result).toHaveAccessibleDescription(/null.*permanently blocks/);
  const notice = await open("authorized");
  await expect(notice).toContainText("A replacement is authorized");
  await expect(notice).toContainText("content");
  await expect(notice).toContainText("null records only the charge");
  await expect(notice).toContainText("another paid call");
  await expect(await open("original")).toContainText("already has its own receipt");
  await expect(await open("dispatched")).toContainText(
    "null settles the charge and permanently blocks replay",
  );
});
test("assistant settings change during a live turn without relabeling steering or previous messages", async ({
  page,
  request,
}) => {
  const controls = page.locator("yp-live-workflow-assistant-settings");
  const settings = controls.getByRole("button", {
    name: "Assistant settings",
    exact: true,
  });
  await request.post("/__fixture/assistant-active");
  await settings.click();
  await expect(controls.getByRole("status")).toContainText(
    "Running: test-codex · max reasoning · Standard",
  );
  await controls
    .getByRole("combobox", { name: "Assistant model", exact: true })
    .fill("fixture-codex");
  await controls
    .getByRole("combobox", { name: "Reasoning effort", exact: true })
    .selectOption("high");
  await controls
    .getByRole("combobox", { name: "Response speed", exact: true })
    .selectOption("fast");
  await controls
    .getByRole("button", { name: "Apply to next turn", exact: true })
    .click();
  await expect(settings).toHaveAttribute("title", /Running: test-codex/);
  await expect(settings).toContainText("Next turn");
  await expect(controls.getByRole("dialog")).toBeHidden();
  await expect(controls.getByText(/Saved for the next turn/)).toBeVisible();
  await controls.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: "/tmp/skills-first-assistant-settings-compact.png",
    fullPage: true,
  });
  await settings.click();
  await expect(controls.getByText(/Running: test-codex/)).toBeVisible();
  await page.screenshot({
    path: "/tmp/skills-first-assistant-settings-dialog.png",
    fullPage: true,
  });
  await page.keyboard.press("Escape");
  await expect(controls.getByRole("dialog")).toBeHidden();
  await expect(settings).toBeFocused();
  const message = page.getByRole("textbox", {
    name: "Message Skills First Assistant",
    exact: true,
  });
  await message.fill("Steer with the original settings.");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await page
    .getByRole("checkbox", { name: "Steer current turn", exact: true })
    .check();
  const { snapshot } = await (await request.get("/__fixture")).json();
  const sent = page.waitForRequest("**/groups/1/chat");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await sent).postDataJSON()).toMatchObject({
    steer: true,
    expectedTurnId: snapshot.assistantSession.turnId,
  });
  await expect(
    page.getByText("Steering: test-codex · max reasoning · Standard", {
      exact: true,
    }),
  ).toBeVisible();
  await request.post("/__fixture/assistant-complete");
  await expect(settings).not.toHaveAttribute("title", /Running:/);
  await message.fill("Use the new settings for this message.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByText("Requested: fixture-codex · high reasoning · Fast", {
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await settings.click();
  await expect(controls.getByText(/Running: fixture-codex/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByText("Steering: test-codex · max reasoning · Standard", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Requested: fixture-codex · high reasoning · Fast", {
      exact: true,
    }),
  ).toBeVisible();
});
test("a chat draft survives operator takeover only for its original user and workspace", async ({
  page,
  request,
}) => {
  const workflow = page.locator("yp-live-workflow");
  const refresh = () => workflow.evaluate((el) =>
    (el as unknown as { refresh(): Promise<void> }).refresh(),
  );
  let operator = 10, user = 10, workspaceId = "one";
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const state = (await response.json()) as YpWorkflowSnapshot;
    state.workspace.id = workspaceId;
    state.workspace.operator!.userId = operator;
    state.permissions.userId = user;
    await route.fulfill({ response, json: state });
  });
  const posts: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/chat")) posts.push(req.url());
  });
  await refresh();
  const composer = workflow.locator(".composer textarea");
  await composer.fill("Preserve this draft");
  operator = 20;
  await refresh();
  await expect(page.getByText("Take operator control to send a message.")).toBeVisible();
  await expect(composer).toBeDisabled();
  await workflow.locator("form.composer").evaluate((form) =>
    (form as unknown as { requestSubmit(): void }).requestSubmit(),
  );
  operator = 10;
  await refresh();
  await expect(composer).toHaveValue("Preserve this draft");
  await expect(composer).toBeEnabled();
  expect(posts).toEqual([]);

  await request.post("/__fixture/assistant-active");
  await page.getByRole("checkbox", { name: "Steer current turn" }).check();
  operator = 20;
  await refresh();
  await request.post("/__fixture/assistant-complete");
  operator = 10;
  await refresh();
  await expect(composer).toHaveValue("Preserve this draft");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Use draft for new turn" })).toBeVisible();

  user = operator = 20;
  await refresh();
  await expect(composer).toHaveValue("");
  await composer.fill("Only workspace one");
  workspaceId = "two";
  await refresh();
  await expect(composer).toHaveValue("");
});
test("a steering draft cannot start a new turn when its target finishes", async ({
  page,
  request,
}) => {
  const posts: unknown[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/chat"))
      posts.push(req.postDataJSON());
  });
  const message = page.getByLabel("Message Skills First Assistant");
  const send = page.getByRole("button", { name: "Send", exact: true });
  const draft = "Only inspect the first job.";
  await request.post("/__fixture/assistant-active");
  await page.getByRole("checkbox", { name: "Steer current turn" }).check();
  await message.fill(draft);
  await expect(send).toBeEnabled();
  await request.post("/__fixture/assistant-complete");
  await expect(page.getByText("Working on your request…")).toBeHidden();
  await expect(send).toBeDisabled();
  await expect(page.getByText(/The turn you were steering has ended/)).toBeVisible();
  await message.press("Control+Enter");
  await expect(message).toHaveValue(draft);
  await page.getByRole("button", { name: "Use draft for new turn" }).click();
  await expect(send).toBeEnabled();
  await expect(message).toHaveValue(draft);
  expect(posts).toEqual([]);
  await send.click();
  await expect(message).toHaveValue("");
  expect(posts).toEqual([{ text: draft, steer: false }]);
});
test("assistant settings preserve edits on failure, detect competing changes and support cancel", async ({
  page,
  request,
}) => {
  const controls = page.locator("yp-live-workflow-assistant-settings");
  const settings = controls.getByRole("button", {
    name: "Assistant settings",
    exact: true,
  });
  await settings.click();
  const model = controls.getByRole("combobox", {
    name: "Assistant model",
    exact: true,
  });
  const apply = controls.getByRole("button", {
    name: "Apply to next turn",
    exact: true,
  });
  await model.fill("fixture-codex");
  await page.route(
    "**/assistant-settings",
    (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Settings temporarily unavailable" }),
      }),
    { times: 1 },
  );
  await apply.click();
  await expect(controls.getByRole("alert")).toHaveText(
    "Settings temporarily unavailable",
  );
  await expect(model).toHaveValue("fixture-codex");
  await expect(page.locator(".composer button.primary")).toBeDisabled();
  await request.post("/__fixture/assistant-settings", {
    data: { codexModel: "another-tab-model", codexReasoningEffort: "low" },
  });
  await expect(
    controls.getByText(/Assistant settings changed elsewhere/),
  ).toBeVisible();
  await expect(model).toHaveValue("fixture-codex");
  await expect(apply).toBeDisabled();
  await controls
    .getByRole("button", { name: "Reload settings", exact: true })
    .click();
  await expect(model).toHaveValue("another-tab-model");
  await expect(
    controls.getByRole("combobox", { name: "Reasoning effort", exact: true }),
  ).toHaveValue("low");
  await model.fill("cancel-me");
  await controls.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(controls.getByRole("dialog")).toBeHidden();
  await expect(settings).toContainText("another-tab-model");
  await expect(settings).toBeFocused();
  await settings.click();
  await model.fill("discard-with-escape");
  await page.keyboard.press("Escape");
  await expect(settings).toContainText("another-tab-model");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
});
test("members can see assistant settings but cannot edit or load models", async ({
  page,
  request,
}) => {
  await request.post("/__fixture/member");
  await page.reload();
  const controls = page.locator("yp-live-workflow-assistant-settings");
  await controls
    .getByRole("button", { name: "Assistant settings", exact: true })
    .click();
  await expect(
    controls.getByRole("combobox", { name: "Assistant model", exact: true }),
  ).toBeDisabled();
  await expect(
    controls.getByRole("combobox", { name: "Reasoning effort", exact: true }),
  ).toBeDisabled();
  await expect(
    controls.getByRole("combobox", { name: "Response speed", exact: true }),
  ).toBeDisabled();
  await expect(
    controls.getByRole("button", { name: "Apply to next turn", exact: true }),
  ).toHaveCount(0);
  await expect(
    controls.getByRole("button", { name: "Load models", exact: true }),
  ).toHaveCount(0);
  await expect(
    controls.getByRole("button", {
      name: "Close assistant settings",
      exact: true,
    }),
  ).toBeEnabled();
});
test("research coverage explains empty findings, limits and source quality without opening raw JSON", async ({
  page,
}) => {
  await page.route("**/runs/*/results?*", async (route) => {
    const response = await route.fetch();
    const results = (await response.json()) as YpWorkflowResultPage;
    results.rows[0].value.analysis = {
      research: {
        licenses: {
          status: "unknown",
          citations: [],
          gaps: ["The retrieved page describes a different occupation."],
          conflicts: [],
          review: { issues: ["No applicable requirement quote is available."] },
          limits: { exhausted: true },
          sources: [
            {
              title: "Retrieved classification",
              url: "https://example.gov/classification",
              authority: "secondary",
              jurisdictionMatches: false,
              truncated: true,
            },
          ],
        },
      },
    };
    await route.fulfill({ response, json: results });
  });
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  await panel
    .getByRole("combobox", { name: "Result run", exact: true })
    .selectOption("33333333-3333-4333-8333-333333333333");
  const card = panel.locator("article").first();
  await card.getByText("License and legal research", { exact: true }).click();
  await card
    .getByText("License and degree research · Needs review", { exact: true })
    .click();
  await expect(
    card.getByText("The retrieved page describes a different occupation.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    card.getByText("No applicable requirement quote is available.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    card.getByText(/Configured research limit reached/),
  ).toBeVisible();
  await expect(
    card.getByText("1 source checked · 0 cited excerpts", { exact: true }),
  ).toBeVisible();
  const source = card.getByRole("link", {
    name: "Retrieved classification",
    exact: true,
  });
  await expect(source).toHaveAttribute(
    "href",
    "https://example.gov/classification",
  );
  await expect(source.locator("..")).toContainText("Incomplete document");
  await expect(source.locator("..")).toContainText("Different jurisdiction");
  await expect(source.locator("..")).toContainText("Secondary source");
  await expect(card.locator("pre").last()).toBeHidden();
  await card.screenshot({ path: "/tmp/skills-first-research-coverage.png" });
});
test("rejected rewrites distinguish the full original from split level passages", async ({ page }) => {
  const original = "Junior qualifications.\nSenior qualifications.";
  await page.route("**/runs/*/results?*", async (route) => {
    const response = await route.fetch();
    const results = (await response.json()) as YpWorkflowResultPage;
    for (const [index, { value }] of results.rows.slice(0, 3).entries()) {
      value.analysis = { rewriteDisposition: "original_for_review" };
      delete value.rewrittenText;
      delete value.originalText;
      if (index === 0) value.originalText = original;
      value.text = ["Junior qualifications.", "Senior qualifications.", "Unsplit description."][index];
    }
    await route.fulfill({ response, json: results });
  });
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const cards = page.locator("yp-live-workflow-results article");
  const originalLabel = "Read original description";
  const levelLabel = "Read level text";
  const read = async (index: number, label: string, text: string) => {
    const summary = cards.nth(index).getByText(label, { exact: true });
    await summary.click();
    await expect(summary.locator("..").locator("pre")).toHaveJSProperty("textContent", text);
  };
  await read(0, originalLabel, original);
  await read(0, levelLabel, "Junior qualifications.");
  await expect(cards.nth(1).getByText(originalLabel)).toHaveCount(0);
  await read(1, levelLabel, "Senior qualifications.");
  await read(2, originalLabel, "Unsplit description.");
  await expect(cards.nth(2).getByText(levelLabel)).toHaveCount(0);
});
test("Idaho browser checks match unverified Yes and No proposals on the same job", async ({
  page,
}) => {
  await page.route("**/runs/*/results?*", async (route) => {
    const response = await route.fetch();
    const results = (await response.json()) as YpWorkflowResultPage;
    const row = results.rows[0].value;
    const job = row as unknown as YpSkillsFirstJobDescription;
    const degree = job.degreeAnalysis;
    degree.degreeRequirementStatus.isDegreeMandatory = false;
    degree.degreeRequirementStatus.hasAlternativeQualifications = true;
    degree.degreeRequirementStatus.isDegreeDesirable = true;
    degree.professionalLicenseRequirement.isLicenseRequired = true;
    row.analysis = {
      mandatory: { status: "unknown" },
      desirable: { status: "known" },
      licenses: { status: "unknown" },
    };
    await route.fulfill({ response, json: results });
  });
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  await panel
    .getByRole("combobox", { name: "Result run", exact: true })
    .selectOption("33333333-3333-4333-8333-333333333333");
  const card = panel.locator("article").first();
  const details = card.locator("details").filter({
    has: page.getByText("Original, evidence and full record", { exact: true }),
  });
  await details.locator("summary").click();
  const row = JSON.parse(await details.locator("pre").innerText());
  for (const [label, displayed] of expectedIdahoResultFields(row)) {
    await expect(
      card.getByText(label, { exact: true }).locator("..").locator("dd"),
    ).toHaveText(displayed);
  }
});

test("review results: pagination, search, unknowns, children and trial comparison", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  await panel
    .getByRole("combobox", { name: "Result run", exact: true })
    .selectOption("33333333-3333-4333-8333-333333333333");
  await expect(panel.getByText("25 matching results")).toBeVisible();
  await expect(panel.locator("article")).toHaveCount(20);
  const findings = panel
    .getByRole("region", { name: "Skills First findings" })
    .first();
  await expect(findings).toBeVisible();
  await expect(
    findings.getByText("Unique ID", { exact: true }).locator(".."),
  ).toContainText("Fixture jurisdiction | 000 | Technician series | Junior");
  await expect(findings).toContainText("Not checked");
  await expect(
    findings.getByText("Degree mandatory", { exact: true }).locator(".."),
  ).toContainText("Unverified (proposed No)");
  await expect(
    findings.getByText("Degree desirable", { exact: true }).locator(".."),
  ).toContainText("Yes");
  await expect(
    findings.locator("dl > div").filter({ hasText: "License required" }),
  ).toContainText("Unknown");
  await findings
    .getByText("Degree paths and evidence", { exact: true })
    .click();
  await expect(findings).toContainText("Degree explanation unavailable");
  await expect(
    findings.locator("details").filter({ hasText: "Degree paths and evidence" }).locator("blockquote"),
  ).toHaveText(["Preferred qualifications:", "A diploma is preferred."]);
  await findings
    .getByText("License and legal research", { exact: true })
    .click();
  await expect(findings.getByText(/No legal research results/)).toBeVisible();
  await panel.locator("article").first().screenshot({
    path: "/tmp/skills-first-format-review/results-findings.png",
  });
  await panel.getByRole("button", { name: "Next results" }).click();
  await expect(panel.locator("article")).toHaveCount(5);
  await expect(panel.getByText("25 matching results")).toBeInViewport();
  await expect(panel.getByText("25 matching results")).toBeFocused();
  await expect(panel.locator("article details[open]")).toHaveCount(0);
  await panel
    .getByRole("textbox", { name: "Search results", exact: true })
    .fill("Technician 24");
  await panel.getByRole("button", { name: "Search", exact: true }).click();
  await expect(panel.locator("article")).toHaveCount(1);
  await panel
    .getByRole("textbox", { name: "Search results", exact: true })
    .fill("");
  await panel
    .getByRole("combobox", { name: "Show", exact: true })
    .selectOption("unknown");
  // An errored record also has an unknown outcome. Check the consistency
  // summary on the intended job before narrowing the list to failures.
  await expect(panel.locator("article")).toHaveCount(2);
  const unknownFindings = panel
    .locator("article")
    .filter({
      has: page.getByRole("heading", { name: "Technician 1", exact: true }),
    })
    .getByRole("region", { name: "Skills First findings" });
  await expect(unknownFindings).toContainText(
    "7 passed · 0 failed · 2 not applicable",
  );
  await expect(unknownFindings).not.toContainText("7/9");
  await panel
    .getByRole("combobox", { name: "Show", exact: true })
    .selectOption("failed");
  await expect(panel.locator("article")).toHaveCount(1);
  await expect(
    panel.getByText("Unsupported evidence", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("region", { name: "Skills First findings" }),
  ).toContainText(
    "1 passed · 1 failed · 1 not applicable · 1 unknown · 5 not checked",
  );
  await panel
    .getByRole("combobox", { name: "Show", exact: true })
    .selectOption("children");
  await expect(panel.locator("article")).toHaveCount(2);
  await panel
    .getByRole("combobox", { name: "Compare with", exact: true })
    .selectOption("77777777-7777-4777-8777-777777777777");
  await expect(
    panel.getByText("Alternative model wording", { exact: true }),
  ).toHaveCount(2);
  await expect(panel.getByText(/Parent: Technician series/)).toHaveCount(4);
  await panel.getByText("Models by agent", { exact: true }).last().click();
  await expect(panel.locator("table").last()).toContainText(
    "fixture-previous-model",
  );
  await expect(panel.locator("table").last()).toContainText(
    "xhigh (model default)",
  );
  await page.screenshot({
    path: "/tmp/yp-workflow-results-review.png",
    fullPage: true,
  });
});
test("an obsolete results page cannot steal focus from a newer filter", async ({ page }) => {
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  await expect(panel.getByText("25 matching results")).toBeVisible();

  const release = Promise.withResolvers<void>();
  const nextPage = "**/runs/*/results?offset=20&*";
  await page.route(nextPage, async (route) => {
    await release.promise;
    await route.continue();
  });
  const pending = page.waitForRequest(nextPage);
  await panel.getByRole("button", { name: "Next results" }).click();
  const request = await pending;
  const filter = panel.getByRole("combobox", { name: "Show", exact: true });
  await filter.selectOption("failed");
  await expect(panel.locator("article")).toHaveCount(1);
  await filter.focus();

  const finished = finishResponse(page, request);
  release.resolve();
  await finished;
  await expect(filter).toBeFocused();
  await expect(filter).toBeInViewport();
  await expect(panel.locator("article")).toHaveCount(1);
});
test("Results applies the visible search when switching runs and comparisons", async ({ page }) => {
  const first = "33333333-3333-4333-8333-333333333333";
  const second = "77777777-7777-4777-8777-777777777777";
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  const run = panel.getByRole("combobox", { name: "Result run" });
  const compare = panel.getByRole("combobox", { name: "Compare with" });
  const search = panel.getByRole("textbox", { name: "Search results" });
  await run.selectOption(first);
  await expect(panel.getByText("25 matching results")).toBeVisible();
  await search.fill("Technician 24");
  await search.press("Enter");
  await expect(panel.locator("article")).toHaveCount(1);

  await search.clear();
  await run.selectOption(second);
  await expect(search).toHaveValue("");
  await expect(panel.getByText("25 matching results")).toBeVisible();
  await panel.getByRole("button", { name: "Next results" }).click();
  await expect(panel.locator("article")).toHaveCount(5);

  await search.fill("Technician 17");
  await compare.selectOption(first);
  await expect(search).toHaveValue("Technician 17");
  await expect(panel.locator("article")).toHaveCount(1);
  await expect(panel.getByRole("heading", { name: "Technician 17", exact: true })).toHaveCount(2);
  await search.clear();
  await compare.selectOption("");
  await expect(panel.getByText("25 matching results")).toBeVisible();
});
test("Results keeps reused stages and historical cost with the correct side of a comparison", async ({ page }) => {
  const rerunId = "33333333-3333-4333-8333-333333333333";
  const sourceId = "77777777-7777-4777-8777-777777777777";
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const rerun = snapshot.runs.find((run) => run.id === rerunId)!;
    rerun.reuse = {
      runId: sourceId,
      fromNodeId: "analyze",
      nodeIds: ["normalize", "levels"],
      historicalMicros: 150_000,
    };
    await route.fulfill({ response, json: snapshot });
  });
  await page.reload();
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  const selection = panel.getByRole("combobox", { name: "Result run" });
  const compare = panel.getByRole("combobox", { name: "Compare with" });
  const summaries = panel.locator("div.compare > div");
  const disclosure = panel.getByRole("complementary", { name: "Reused analysis" });
  await selection.selectOption(rerunId);
  await compare.selectOption(sourceId);
  await expect(summaries).toHaveCount(2);
  await expect(disclosure).toHaveCount(1);
  await expect(disclosure).toContainText("Normalize records, Split and verify job levels");
  await expect(disclosure).toContainText(sourceId);
  await expect(disclosure).toContainText("Historical processing cost of $0.15");
  await expect(summaries.first()).toContainText("New spending · $0.12 settled");
  await expect(summaries.last()).not.toContainText("Reused stages");
  await summaries.first().getByText("Models by agent").click();
  await expect(summaries.first().locator("table")).toContainText("Normalize records (reused)");
  await selection.selectOption(sourceId);
  await expect(disclosure).toHaveCount(0);
  await compare.selectOption(rerunId);
  await expect(summaries).toHaveCount(2);
  await expect(summaries.first()).not.toContainText("Reused stages");
  await expect(summaries.last()).toContainText("Historical processing cost of $0.15");
});

test("opening Results preserves the run selected in Agents, including after remount", async ({
  page,
}) => {
  const selectedRun = "77777777-7777-4777-8777-777777777777";
  await page
    .getByRole("combobox", { name: "Display", exact: true })
    .selectOption(selectedRun);
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  await expect(
    panel.getByRole("combobox", { name: "Result run", exact: true }),
  ).toHaveValue(selectedRun);
  await expect(
    panel.getByText("Alternative model wording", { exact: true }),
  ).toHaveCount(20);
  await page.getByRole("button", { name: "Agents", exact: true }).click();
  await page.getByRole("button", { name: "Results", exact: true }).click();
  await expect(
    panel.getByRole("combobox", { name: "Result run", exact: true }),
  ).toHaveValue(selectedRun);
  await expect(
    panel.getByText("Alternative model wording", { exact: true }),
  ).toHaveCount(20);
});
test("agent messages update live, filter by node and survive pause, refresh and completion", async ({
  page,
  request,
}) => {
  const graph = page.locator("yp-live-workflow-graph");
  const activity = graph.getByRole("region", { name: "Agent activity" });
  const latest = activity.getByRole("status");
  await expect(latest).toContainText("Checking degrees for Technician 2");
  await expect(latest).toContainText("2/5 records processed");
  await expect(latest.locator("time")).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/,
  );
  const message =
    "Checking evidence for Records Clerk <script>do not execute</script>";
  await request.post("/__fixture/agent-message", { data: { message } });
  await expect(latest).toContainText(message);
  await expect(graph.locator("script")).toHaveCount(0);
  const analyze = graph
    .getByRole("group", { name: "Live workflow agents and data connections" })
    .getByRole("button", { name: "Analyze requirements", exact: true });
  await expect(analyze).toHaveAttribute(
    "aria-description",
    `Running: ${message}`,
  );
  await analyze.focus();
  await analyze.press("Enter");
  await expect(analyze).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("dialog", { name: "Analyze requirements", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(analyze).toBeFocused();
  await activity
    .getByText("Recent messages · Analyze requirements (2)")
    .click();
  await expect(activity.locator("li")).toHaveCount(2);
  await expect(activity.locator("li").first()).toContainText(message);
  await expect(
    activity.locator("li").filter({ hasText: "Normalized 5 job descriptions" }),
  ).toHaveCount(0);
  await activity.getByRole("button", { name: "Show all agents" }).click();
  await expect(analyze).toHaveAttribute("aria-pressed", "false");
  await expect(activity.locator("li")).toHaveCount(3);
  await page.getByRole("button", { name: "pause", exact: true }).click();
  await expect(activity).toContainText("Processing is paused.");
  await expect(analyze).toHaveAttribute(
    "aria-description",
    `Paused: ${message}`,
  );
  await expect(latest.locator('[data-status="running"]')).toHaveCount(0);
  await expect(graph.locator(".flowing")).toHaveCount(0);
  await page.reload();
  await expect(activity).toContainText("Processing is paused.");
  await expect(latest).toContainText(message);
  await page
    .getByRole("button", { name: "Approve allowance and resume" })
    .click();
  await expect(analyze).toHaveAttribute(
    "aria-description",
    `Running: ${message}`,
  );
  await expect(graph.locator(".flowing")).toHaveCount(1);
  await request.post("/__fixture/agent-message", {
    data: { message: "Checking evidence for Records Clerk" },
  });
  await expect(
    latest.getByText("Checking evidence for Records Clerk", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "/tmp/yp-workflow-agent-activity.png",
    fullPage: true,
  });
  await request.post("/__fixture/complete");
  await expect(activity).toContainText("Run completed.");
  await expect(latest).toContainText("Completed · 5/5 records processed");
  await expect(
    page.getByRole("combobox", { name: "Display", exact: true }),
  ).toHaveValue("33333333-3333-4333-8333-333333333333");
  await page
    .getByRole("combobox", { name: "Display", exact: true })
    .selectOption("77777777-7777-4777-8777-777777777777");
  await expect(activity).not.toContainText(message);
  await page
    .getByRole("combobox", { name: "Display", exact: true })
    .selectOption("draft");
  await expect(activity).toHaveCount(0);
});
test("agent model popup edits only the draft and keeps model history across runs", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  const analyze = page
    .locator("yp-live-workflow-graph")
    .getByRole("group", { name: "Live workflow agents and data connections" })
    .getByRole("button", { name: "Analyze requirements", exact: true });
  await analyze.click();
  const dialog = page.getByRole("dialog", {
    name: "Analyze requirements",
    exact: true,
  });
  await expect(
    dialog.getByRole("combobox", { name: "Processing model", exact: true }),
  ).toBeDisabled();
  const history = dialog.getByRole("region", { name: "Model history" });
  await expect(history).toContainText("fixture-previous-model");
  await expect(history).toContainText("xhigh (model default)");
  await history.getByRole("button", { name: /77777777/ }).click();
  await expect(
    dialog.getByRole("combobox", { name: "Processing model", exact: true }),
  ).toHaveValue("fixture-previous-model");
  await dialog
    .getByRole("button", { name: "Edit current draft", exact: true })
    .click();
  const processing = dialog.getByRole("combobox", {
    name: "Processing model",
    exact: true,
  });
  await expect(processing).toBeEnabled();
  await processing.selectOption("fixture-alternative");
  await dialog
    .getByRole("combobox", { name: "Review model", exact: true })
    .selectOption("fixture-model");
  await dialog
    .getByRole("combobox", { name: "Agent reasoning effort", exact: true })
    .selectOption("high");
  await dialog
    .getByRole("spinbutton", {
      name: "Agent spending cap (USD, optional)",
      exact: true,
    })
    .fill("12.50");
  await dialog
    .getByRole("spinbutton", {
      name: "Per-parent record cap (USD, optional)",
      exact: true,
    })
    .fill("0.50");
  await request.post("/__fixture/complete");
  await expect(
    history.getByRole("row").filter({ hasText: "33333333" }),
  ).toContainText("completed");
  await expect(processing).toHaveValue("fixture-alternative");
  await expect(dialog).toContainText(
    "$3.00 input / $9.00 output per 1M tokens",
  );
  await page.screenshot({
    path: "/tmp/yp-workflow-agent-models.png",
    fullPage: true,
  });
  await dialog
    .getByRole("button", { name: "Save agent settings", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const data = await (await request.get("/__fixture")).json();
  const update = data.requests.find((r: any) => r.url.endsWith("/graph"));
  expect(update.body.revision).toBe(1);
  expect(
    update.body.graph.nodes.find((n: any) => n.id === "analyze"),
  ).toMatchObject({
    models: { default: "fixture-alternative", review: "fixture-model" },
    reasoningEffort: "high",
    budgetMicros: 12_500_000,
    recordBudgetMicros: 500_000,
  });
  expect(
    update.body.graph.nodes.find((n: any) => n.id === "levels").models.default,
  ).toBe("fixture-model");
  expect(data.snapshot.workspace.config.codexModel).toBe("test-codex");
  expect(
    data.snapshot.runs[0].graph.nodes.find((n: any) => n.id === "analyze")
      .models.default,
  ).toBe("fixture-model");
  await page.reload();
  await page
    .getByRole("combobox", { name: "Display", exact: true })
    .selectOption("draft");
  await analyze.click();
  await expect(processing).toHaveValue("fixture-alternative");
  await expect(
    dialog.getByRole("combobox", { name: "Review model", exact: true }),
  ).toHaveValue("fixture-model");
  await history.getByRole("button", { name: /33333333/ }).click();
  await expect(processing).toHaveValue("fixture-model");
  await expect(processing).toBeDisabled();
  await expect(dialog).toContainText("max (model default)");
  await dialog.getByRole("button", { name: "Close agent settings" }).click();
  await expect(analyze).toBeFocused();
});
test("agent model choices expose seeded Flex and Priority prices and persist each role independently", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  const analyze = page
    .locator("yp-live-workflow-graph")
    .getByRole("group", { name: "Live workflow agents and data connections" })
    .getByRole("button", { name: "Analyze requirements", exact: true });
  await page
    .getByRole("combobox", { name: "Display", exact: true })
    .selectOption("draft");
  await analyze.click();
  const dialog = page.getByRole("dialog", {
    name: "Analyze requirements",
    exact: true,
  });
  const processing = dialog.getByRole("combobox", {
    name: "Processing model",
    exact: true,
  });
  const review = dialog.getByRole("combobox", {
    name: "Review model",
    exact: true,
  });
  expect(
    await processing
      .locator("optgroup")
      .evaluateAll((groups) => groups.map((group) => group.label)),
  ).toEqual(["Standard", "Flex", "Priority"]);
  const fixture = await (await request.get("/__fixture")).json();
  const catalog: YpWorkflowModel[] = fixture.snapshot.models;
  for (const tier of ["Flex", "Priority"]) {
    const expectedIds = catalog
      .filter((model) => model.inferenceType === tier.toLowerCase())
      .map((model) => model.id)
      .sort();
    expect(expectedIds.length).toBeGreaterThan(0);
    const options = processing.locator(`optgroup[label=${tier}] option`);
    const optionIds = await options.evaluateAll((items) =>
      items.map((item) => item.getAttribute("value")).sort(),
    );
    expect(optionIds).toEqual(expectedIds);
  }
  await processing.selectOption("gpt-6-luna-flex");
  await review.selectOption("gpt-6-luna-priority");
  await expect(dialog).toContainText(
    "$0.05 input / $0.25 output per 1M tokens · Flex",
  );
  await expect(dialog).toContainText(
    "$0.20 input / $1.00 output per 1M tokens · Priority",
  );
  await expect(dialog).toContainText(
    "never automatically retried at Standard prices",
  );
  await page.screenshot({
    path: "/tmp/yp-workflow-agent-service-tiers.png",
    fullPage: true,
  });
  await dialog
    .getByRole("button", { name: "Save agent settings", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  const { snapshot } = await (await request.get("/__fixture")).json();
  expect(
    snapshot.workspace.graph.nodes.find(
      (node: YpWorkflowNode) => node.id === "analyze",
    ).models,
  ).toEqual({ default: "gpt-6-luna-flex", review: "gpt-6-luna-priority" });
  expect(
    snapshot.runs[0].graph.nodes.find(
      (node: YpWorkflowNode) => node.id === "analyze",
    ).models.default,
  ).toBe("fixture-model");
  expect(snapshot.workspace.config.codexModel).toBe("test-codex");
  await page.reload();
  await page
    .getByRole("combobox", { name: "Display", exact: true })
    .selectOption("draft");
  await analyze.click();
  await expect(processing).toHaveValue("gpt-6-luna-flex");
  await expect(review).toHaveValue("gpt-6-luna-priority");
  const history = dialog.getByRole("region", { name: "Model history" });
  await history.getByRole("button", { name: /33333333/ }).click();
  await expect(processing).toHaveValue("fixture-model");
  await expect(processing).toBeDisabled();
  await expect(history).toContainText("Standard");
});

test("saved run inspectors and results show the original model tiers and prices", async ({
  page,
}) => {
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const run = snapshot.runs[0];
    run.graph.nodes.find((node) => node.id === "analyze")!.models = {
      default: "gpt-6-luna-flex",
      review: "gpt-6-luna-priority",
    };
    const models = snapshot.models.filter(
      (model) => model.apiModel === "gpt-6-luna",
    );
    run.modelCatalog!.push(...structuredClone(models));
    for (const model of models) model.outputMicrosPerMillion = 99_000_000;
    await route.fulfill({ response, json: snapshot });
  });
  await page.reload();
  await page
    .locator("yp-live-workflow-graph")
    .getByRole("group", { name: "Live workflow agents and data connections" })
    .getByRole("button", { name: "Analyze requirements", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Analyze requirements",
    exact: true,
  });
  await expect(
    dialog.getByRole("combobox", { name: "Processing model", exact: true }),
  ).toBeDisabled();
  await expect(dialog).toContainText(
    "$0.05 input / $0.25 output per 1M tokens · Flex",
  );
  await expect(dialog).toContainText(
    "$0.20 input / $1.00 output per 1M tokens · Priority",
  );
  const history = dialog
    .getByRole("region", { name: "Model history" })
    .getByRole("row")
    .filter({ hasText: "33333333" });
  await expect(history).toContainText("Flex");
  await expect(history).toContainText("Priority");
  await expect(history).not.toContainText("99.00");
  await dialog.getByRole("button", { name: "Close agent settings" }).click();
  await page.getByRole("button", { name: "Results", exact: true }).click();
  await page.getByText("Models by agent", { exact: true }).click();
  const rows = page.locator("yp-live-workflow-results").getByRole("row");
  await expect(
    rows
      .filter({ hasText: "gpt-6-luna-flex" })
      .getByRole("cell", { name: "Flex", exact: true }),
  ).toBeVisible();
  await expect(
    rows
      .filter({ hasText: "gpt-6-luna-priority" })
      .getByRole("cell", { name: "Priority", exact: true }),
  ).toBeVisible();
});

test("bulk reuse controls keep the original inputs and require a separate estimate and approval", async ({
  page,
}) => {
  let original: YpWorkflowRun | undefined;
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    snapshot.workspace.activeRunId = null;
    original = snapshot.runs[0];
    original.mode = "bulk";
    original.status = "completed";
    original.reservedMicros = 0;
    original.stageOutputs = {};
    original.assetIds = [
      snapshot.assets.find((a) => a.source === "upload")!.id,
    ];
    await route.fulfill({ response, json: snapshot });
  });
  let requested: unknown;
  let starts = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/start")) starts++;
  });
  await page.route("**/api/live-workflows/groups/1/runs", async (route) => {
    requested = route.request().postDataJSON();
    await route.fulfill({
      json: {
        ...original!,
        id: "99999999-9999-4999-8999-999999999999",
        status: "awaiting_approval",
        approvedAt: undefined,
        spentMicros: 0,
        estimate: {
          trialRunId: "fresh-trial",
          sampleCount: 5,
          populationCount: original!.inputCount,
          expectedMicros: 100000,
          upperMicros: 200000,
          notes: ["Remaining stages only; fresh full trial required"],
          fingerprint: "fixture",
        },
      },
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.getByText("Reuse completed analysis", { exact: true }).click();
  await page
    .getByRole("combobox", { name: "Completed run", exact: true })
    .selectOption(original!.id);
  await page
    .getByRole("combobox", { name: "Restart from agent", exact: true })
    .selectOption("rewrite");
  await expect(
    page.getByRole("button", { name: /Run \d+-record trial/ }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Estimate full run", exact: true })
    .click();
  expect(requested).toMatchObject({
    mode: "bulk",
    assetIds: original!.assetIds,
    reuse: { runId: original!.id, fromNodeId: "rewrite" },
  });
  await expect(
    page.getByRole("heading", { name: "Approve bulk processing", exact: true }),
  ).toBeVisible();
  expect(starts).toBe(0);
});

test("agent popup preserves edits during live refresh and rejects stale draft saves", async ({
  page,
  request,
}) => {
  await page
    .getByRole("combobox", { name: "Display", exact: true })
    .selectOption("draft");
  await page
    .locator("yp-live-workflow-graph")
    .getByRole("group", { name: "Live workflow agents and data connections" })
    .getByRole("button", { name: "Analyze requirements", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Analyze requirements",
    exact: true,
  });
  const processing = dialog.getByRole("combobox", {
    name: "Processing model",
    exact: true,
  });
  await processing.selectOption("fixture-alternative");
  await request.post("/__fixture/draft-change");
  await expect(dialog.getByRole("alert")).toContainText("draft changed");
  await expect(processing).toHaveValue("fixture-alternative");
  await expect(
    dialog.getByRole("button", { name: "Save agent settings" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Reload current draft" }).click();
  await expect(processing).toHaveValue("fixture-model");
  await expect(
    dialog.getByRole("button", { name: "Save agent settings" }),
  ).toBeEnabled();
  await processing.selectOption("fixture-alternative");
  await page.keyboard.press("Escape");
  const data = await (await request.get("/__fixture")).json();
  expect(
    data.requests.filter((r: any) => r.url.endsWith("/graph")),
  ).toHaveLength(0);
});
test("chat sanitization preserves Markdown and safe links with ESM dependencies", async ({
  page,
  request,
}) => {
  await request.post("/__fixture/chat-message", {
    data: {
      text: [
        "## Sanitizer regression",
        "**Strong** and *emphasis* and ~~removed~~.",
        "- First record\n- Second record",
        "```html\n<script>window.chatXss = true</script>\n```",
        "| Job | Result |\n| --- | --- |\n| Clerk | Reviewed |",
        '[Download](/api/live-workflows/groups/1/assets/result/download "Results") [Mail](mailto:review@example.com) [Source](https://example.com/source)',
        '<a href="http://example.com" target="_self" rel="opener" onclick="window.chatXss = true">HTTP source</a>',
        '<a href="//example.com">Protocol relative</a>',
        '<a href="\\\\example.com">Backslash relative</a>',
        '<a href="&#47;&#47;example.com">Encoded relative</a>',
        '<a href="ftp://example.com/file">FTP</a>',
        '<a href="data:text/html,unsafe">Data URL</a>',
        '<a href="jav&#x61;script:alert(1)">Encoded script</a>',
        '<a href="java&#x09;script:alert(1)">Control character script</a>',
        '<p id="clobber" class="unexpected" style="display:none" data-secret="value" aria-label="fake">Plain paragraph</p>',
        '<script>window.chatXss = true</script><img src="/missing" onerror="window.chatXss = true"><iframe src="/missing"></iframe><svg onload="window.chatXss = true"></svg><math><mtext>unexpected math</mtext></math>',
      ].join("\n\n"),
    },
  });
  const reply = page
    .locator("yp-live-workflow-message .markdown")
    .filter({ hasText: "Sanitizer regression" });
  await expect(reply.locator("h2")).toHaveText("Sanitizer regression");
  await expect(reply.locator("strong")).toHaveText("Strong");
  await expect(reply.locator("em")).toHaveText("emphasis");
  await expect(reply.locator("del")).toHaveText("removed");
  await expect(reply.locator("li")).toHaveCount(2);
  await expect(reply.locator("pre code")).toContainText("<script>");
  await expect(reply.locator("table tbody td")).toHaveText([
    "Clerk",
    "Reviewed",
  ]);
  const safeLinks = [
    ["Download", "/api/live-workflows/groups/1/assets/result/download"],
    ["Mail", "mailto:review@example.com"],
    ["Source", "https://example.com/source"],
    ["HTTP source", "http://example.com"],
  ];
  for (const [name, href] of safeLinks) {
    const link = reply.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  }
  await expect(reply.getByRole("link", { name: "Download" })).toHaveAttribute(
    "title",
    "Results",
  );
  await expect(reply.locator("a[href]")).toHaveCount(safeLinks.length);
  await expect(reply.locator("a")).toHaveCount(11);
  await expect(
    reply.locator(
      "script, img, iframe, svg, math, [onclick], [onerror], [id], [class], [style], [data-secret], [aria-label]",
    ),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => Reflect.get(globalThis, "chatXss")),
  ).toBeUndefined();
});

test("chat uses the signed-in profile and safely formats Codex replies", async ({
  page,
  request,
}) => {
  await expect(
    page.getByRole("heading", {
      name: "Talk with Skills First Assistant",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", {
      name: "Message Skills First Assistant",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page
      .locator("yp-live-workflow-message")
      .getByText("Skills First Assistant", { exact: true }),
  ).toBeVisible();
  const userMessage = page.locator("yp-live-workflow-message").filter({
    hasText: "Review these job descriptions and propose a small trial.",
  });
  await expect(
    userMessage.getByRole("img", { name: "Alex Morgan profile image" }),
  ).toBeVisible();
  await expect(userMessage.locator("img")).toHaveAttribute(
    "src",
    "/fixture-avatar.svg",
  );
  await expect(
    page
      .locator("yp-live-workflow-message strong")
      .getByText("five job descriptions", { exact: true }),
  ).toBeVisible();
  await request.post("/__fixture/chat-message", {
    data: {
      text: '**Ready to review**\n\n- First record\n- Second record\n\n[Source](https://example.com/source) [Unsafe](javascript:alert(1))\n\n<script>window.chatXss = true</script><img src="/missing" onerror="window.chatXss = true"><a href="https://example.com" onclick="window.chatXss = true">Link</a>',
    },
  });
  const reply = page
    .locator("yp-live-workflow-message")
    .filter({ hasText: "Ready to review" });
  await expect(
    reply.locator("strong").getByText("Ready to review", { exact: true }),
  ).toBeVisible();
  await expect(reply.locator("li")).toHaveCount(2);
  await expect(
    reply.getByRole("link", { name: "Source", exact: true }),
  ).toHaveAttribute("rel", "noopener noreferrer");
  await expect(
    reply.locator("script, img, [onclick], [onerror], [href^='javascript:']"),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => Reflect.get(globalThis, "chatXss")),
  ).toBeUndefined();
  // Login updates replace the image; another operator's historical messages keep their identity.
  await page.evaluate(() =>
    Reflect.get(globalThis, "document").dispatchEvent(
      new CustomEvent("yp-logged-in", {
        detail: { id: 10, name: "Alex Morgan", UserProfileImages: [] },
      }),
    ),
  );
  await expect(userMessage.locator("img")).toHaveCount(0);
  await expect(userMessage.getByText("AM", { exact: true })).toBeVisible();
  await page.evaluate(() =>
    Reflect.get(globalThis, "document").dispatchEvent(
      new CustomEvent("yp-logged-in", {
        detail: { id: 20, name: "Another User", UserProfileImages: [] },
      }),
    ),
  );
  await expect(
    userMessage.getByText("Group operator", { exact: true }),
  ).toBeVisible();
  await expect(
    userMessage.getByText("Another User", { exact: true }),
  ).toHaveCount(0);
  await page.evaluate(() =>
    Reflect.get(globalThis, "document").dispatchEvent(
      new CustomEvent("yp-logged-in", { detail: null }),
    ),
  );
  await expect(
    userMessage.getByText("Group operator", { exact: true }),
  ).toBeVisible();
});
test("graph can fit and zoom while chat and controls fit a narrow screen", async ({
  page,
}) => {
  const graph = page.locator("yp-live-workflow-graph");
  await graph.getByRole("button", { name: "Fit", exact: true }).click();
  const canvas = graph.getByRole("group", {
    name: "Live workflow agents and data connections",
  });
  expect(
    await canvas.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  const fitZoom = await graph.locator(".zoom-value").textContent();
  await graph.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(graph.locator(".zoom-value")).not.toHaveText(fitZoom!);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("heading", {
      name: "Talk with Skills First Assistant",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page
      .locator("html")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await graph.getByRole("button", { name: "Fit", exact: true }).click();
  await page.screenshot({
    path: "/tmp/yp-workflow-mobile.png",
    fullPage: true,
  });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect.poll(() => canvas.evaluate((el) =>
      el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
    )).toBe(true);
  }
  await graph.getByRole("button", { name: "Locate Analyze requirements in graph" }).click();
  await expect(graph.locator(".zoom-value")).toHaveText("100%");
  await expect(canvas.getByRole("button", { name: "Analyze requirements", exact: true }))
    .toBeInViewport({ ratio: 0.98 });
  await graph
    .getByRole("group", { name: "Live workflow agents and data connections" })
    .getByRole("button", { name: "Analyze requirements", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Analyze requirements",
    exact: true,
  });
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: "/tmp/yp-workflow-agent-models-mobile.png" });
  await page.keyboard.press("Escape");
});
test("connections, binary uploads and targeted trials", async ({
  page,
  request,
}) => {
  await request.post("/__fixture/complete");
  await page.reload();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page
    .getByRole("button", { name: "Approve connection", exact: true })
    .click();
  await expect(page.getByText("Pilot jobs", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Test connection", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Import a version", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "pilot-import.json" }),
  ).toBeVisible();
  await page.locator("input[type=file]").setInputFiles({
    name: "uploaded-jobs.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,text\nNew job,Description\n"),
  });
  await expect(
    page.getByRole("link", { name: "uploaded-jobs.csv" }),
  ).toBeVisible();
  await page.getByLabel("Trial records", { exact: true }).fill("2");
  await page.getByLabel("Trial records", { exact: true }).press("Tab");
  await page.getByLabel("Experiment scope").selectOption("analyze");
  await page.getByRole("button", { name: "Run 2-record trial" }).click();
  await expect(
    page.getByText("trial · running", { exact: true }),
  ).toBeVisible();
  const { requests } = await (await request.get("/__fixture")).json();
  expect(requests.find((r: any) => r.url.endsWith("/runs")).body).toMatchObject(
    {
      mode: "trial",
      sampleCount: 2,
      targetNodeId: "analyze",
    },
  );
});
test("Usage loads during a pending preview and retains its ledger when the preview fails", async ({ page }) => {
  const release = Promise.withResolvers<void>();
  // Keep the event stream's background refresh from satisfying the tab read.
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    await release.promise;
    await route.continue();
  });
  const path = "**/assets/*/preview";
  await page.route(path, async (route) => {
    await release.promise;
    await route.fulfill({ status: 409, json: { error: "Preview unavailable" } });
  });
  try {
    await page.getByRole("button", { name: "Data", exact: true }).click();
    const preview = page.waitForRequest(path);
    await page.getByRole("button", { name: "Preview", exact: true }).first().click();
    await preview;
    await page.getByRole("button", { name: "Usage", exact: true }).click();
    const ledger = page.locator(".requests");
    await expect(ledger).toContainText("Fixture model request");
    release.resolve();
    await expect(page.getByRole("alert")).toContainText("Preview unavailable");
    await expect(ledger).toContainText("Fixture model request");
  } finally {
    release.resolve();
  }
});

test("Usage coalesces live refreshes and displays each slow ledger response", async ({ page, request }) => {
  const replies = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
  let reads = 0;
  await page.route("**/groups/1/usage", async (route) => {
    const index = reads++;
    await replies[index]?.promise;
    await route.fulfill({ json: [{
      id: `request-${index}`, description: `Ledger update ${index + 1}`,
      status: "settled", maximumMicros: 100000, actualMicros: 12000,
    }] });
  });
  const progress = async (message: string) => {
    await request.post("/__fixture/agent-message", { data: { message } });
    // Wait for the real event stream, its timer, and the resulting snapshot.
    await expect.poll(() => page.locator("yp-live-workflow").evaluate((element) =>
      (element as unknown as { snapshot: YpWorkflowSnapshot }).snapshot.runs[0].nodeStates.analyze.message,
    )).toBe(message);
  };
  const ledger = page.locator(".requests");
  try {
    await page.getByRole("button", { name: "Usage", exact: true }).click();
    await expect.poll(() => reads).toBe(1);
    await progress("First update while reading usage");
    await progress("Second update while reading usage");
    expect(reads).toBe(1);

    replies[0].resolve();
    await expect(ledger).toContainText("Ledger update 1");
    await expect.poll(() => reads).toBe(2);
    await expect(page.getByText("Loading usage…")).toHaveCount(0);
    await progress("Another update during the follow-up");
    expect(reads).toBe(2);

    replies[1].resolve();
    await expect(ledger).toContainText("Ledger update 2");
    await expect.poll(() => reads).toBe(3);
    replies[2].resolve();
    await expect(ledger).toContainText("Ledger update 3");
    expect(reads).toBe(3);
  } finally {
    for (const reply of replies) reply.resolve();
  }
});

test("Usage retries an unavailable ledger without showing stale charges", async ({ page }) => {
  const usage = page.getByRole("button", { name: "Usage", exact: true });
  await usage.click();
  await expect(page.locator(".requests")).toContainText("Fixture model request");
  let unavailable = true;
  await page.route("**/groups/1/usage", (route) => unavailable
    ? route.fulfill({ status: 502, json: { error: "Ledger unavailable" } })
    : route.continue());
  await usage.click();
  await expect(page.getByRole("alert")).toContainText("Ledger unavailable");
  await expect(page.locator(".requests")).toHaveCount(0);
  unavailable = false;
  await page.getByRole("button", { name: "Retry usage" }).click();
  await expect(page.locator(".requests")).toContainText("Fixture model request");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("Usage ignores an earlier read that fails after the ledger is refreshed", async ({ page }) => {
  const release = Promise.withResolvers<void>();
  const path = "**/groups/1/usage";
  await page.route(path, async (route) => {
    await release.promise;
    await route.fulfill({ status: 502, json: { error: "Outdated ledger error" } });
  }, { times: 1 });
  try {
    const first = page.waitForRequest(path);
    const usage = page.getByRole("button", { name: "Usage", exact: true });
    await usage.click();
    const pending = await first;
    await page.getByRole("button", { name: "Data", exact: true }).click();
    await usage.click();
    await expect(page.locator(".requests")).toContainText("Fixture model request");
    const finished = finishResponse(page, pending);
    release.resolve();
    await finished;
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.locator(".requests")).toContainText("Fixture model request");
  } finally {
    release.resolve();
  }
});

for (const step of ["draft", "start"] as const) {
  test(`opening Usage while the trial ${step} is pending preserves its failure`, async ({ page, request }) => {
    await request.post("/__fixture/complete");
    await page.reload();
    await page.getByRole("button", { name: "Data", exact: true }).click();
    await page.getByRole("checkbox", { name: "Select jobs.csv" }).check();
    const path = step === "draft" ? "**/groups/1/runs" : "**/runs/*/start";
    const release = Promise.withResolvers<void>();
    const error = `The trial ${step} failed.`;
    await page.route(path, async (route) => {
      await release.promise;
      await route.fulfill({ status: 409, json: { error } });
    });
    try {
      const pending = page.waitForRequest(path);
      await page.getByRole("button", { name: /Run \d+-record trial/ }).click();
      await pending;
      const usage = page.waitForResponse("**/groups/1/usage");
      await page.getByRole("button", { name: "Usage", exact: true }).click();
      await usage;
      release.resolve();
      await expect(page.getByRole("alert")).toContainText(error);
    } finally {
      release.resolve();
    }
  });
}

for (const [launch, stop] of [
  ["trial", "pause"],
  ["bulk", "cancel"],
  ["resume", "cancel"],
] as const) {
  test(`${stop} stays available during ${launch} preparation on the initiating page`, async ({ page, request }) => {
    const bar = page.getByRole("region", { name: "Run status" });
    const pause = bar.getByRole("button", { name: "pause", exact: true });
    const cancel = bar.getByRole("button", { name: "cancel", exact: true });
    const resume = page.getByRole("button", { name: "Approve allowance and resume" });
    if (launch === "resume") {
      await pause.click();
      await expect(resume).toBeEnabled();
    } else {
      await request.post("/__fixture/complete");
      await page.reload();
      // A prior selection must not hide the newly queued run.
      await page.getByRole("combobox", { name: "Display" }).selectOption("77777777-7777-4777-8777-777777777777");
      await page.getByRole("button", { name: "Data", exact: true }).click();
      await page.getByRole("checkbox", { name: "Select jobs.csv" }).check();
      if (launch === "bulk") {
        await page.getByRole("button", { name: "Estimate full run" }).click();
        await page.getByLabel("Maximum approved spend (USD)", { exact: true }).fill("1.25");
      }
    }
    const releaseLaunch = Promise.withResolvers<void>();
    const releaseStop = Promise.withResolvers<void>();
    const launchPath = `**/runs/*/${launch === "resume" ? "resume" : "start"}`;
    await page.route(launchPath, async (route) => {
      if (launch === "resume") await route.fetch();
      else await request.post("/__fixture/queued");
      await releaseLaunch.promise;
      await route.fulfill(launch === "resume"
        ? { status: 409, json: { error: "Superseded resume" } }
        : { json: { ok: true } });
    });
    const stopPath = `**/runs/*/${stop}`;
    await page.route(stopPath, async (route) => {
      await releaseStop.promise;
      await route.continue();
    });
    try {
      if (launch === "resume") await resume.click();
      else await page.getByRole("button", {
        name: launch === "trial" ? /Run \d+-record trial/ : "Approve and start this revision",
      }).click();
      await expect(bar).toContainText(launch === "resume" ? "running" : "queued");
      await expect(pause).toBeEnabled();
      await expect(cancel).toBeEnabled();
      const sent = page.waitForRequest(stopPath);
      if (stop === "cancel") page.once("dialog", (dialog) => dialog.accept());
      await (stop === "cancel" ? cancel : pause).click();
      await sent;
      await expect(pause).toBeDisabled();
      await expect(cancel).toBeDisabled();
      const refresh = page.waitForResponse("**/api/live-workflows/groups/1");
      releaseLaunch.resolve();
      await refresh;
      await expect(cancel).toBeDisabled();
      releaseStop.resolve();
      await expect(bar).toContainText(stop === "cancel" ? "cancelled" : "paused");
      await expect(page.getByRole("alert")).toHaveCount(0);
    } finally {
      releaseLaunch.resolve();
      releaseStop.resolve();
    }
  });
}
for (const [operation, immediate] of [["pause", false], ["cancel", false], ["pause", true]] as const) {
  test(`an external ${operation} releases a hanging launch ${immediate ? "before the first refresh" : "in the initiating tab"}`, async ({ page, request }) => {
    const bar = page.getByRole("region", { name: "Run status" });
    const resume = page.getByRole("button", { name: "Approve allowance and resume" });
    const validate = page.getByRole("button", { name: /^Validate .* changes$/ });
    await bar.getByRole("button", { name: "pause", exact: true }).click();
    await expect(resume).toBeEnabled();
    const dispatch = Promise.withResolvers<void>();
    const committed = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    const path = "**/runs/*/resume";
    await page.route(path, async (route) => {
      await dispatch.promise;
      await route.fetch();
      committed.resolve();
      await reply.promise;
      await route.fulfill({ status: 409, json: { error: "Superseded resume" } });
    });
    try {
      const original = page.waitForRequest(path);
      await resume.click();
      const pending = await original;
      // A fresh snapshot of the previous pause can arrive before resume is committed.
      await request.post("/__fixture/agent-message", { data: { message: "Previous activity" } });
      await page.locator("yp-live-workflow").evaluate((element) =>
        (element as unknown as { refresh(): Promise<void> }).refresh());
      await expect(resume).toBeDisabled();
      dispatch.resolve();
      await committed.promise;
      if (!immediate) await expect(bar).toContainText("running");
      await expect(validate).toBeDisabled();
      // Another client issues the control while this tab's POST remains pending.
      const stop = await request.post(pending.url().replace(/resume$/, operation));
      expect(stop.ok()).toBe(true);
      await expect(bar).toContainText(operation === "pause" ? "paused" : "cancelled");
      await expect(validate).toBeEnabled();
      if (operation === "pause") await expect(resume).toBeEnabled();
      else {
        await page.getByRole("button", { name: "Data", exact: true }).click();
        await page.getByRole("checkbox", { name: "Select jobs.csv" }).check();
        await expect(page.getByRole("button", { name: /Run \d+-record trial/ })).toBeEnabled();
      }
      const finished = finishResponse(page, pending);
      reply.resolve();
      await finished;
      await expect(page.getByRole("alert")).toHaveCount(0);
    } finally {
      dispatch.resolve();
      reply.resolve();
    }
  });
}
// Simulate a response already in flight when navigation cancels the old
// group's requests. The reply can still reach the handler after the switch.
async function holdGroupRequest(page: Page, path: string, release: Promise<void>) {
  await page.evaluate(() => {
    const fetch = globalThis.fetch;
    globalThis.fetch = (input, init) => fetch(input, { ...init, signal: undefined });
  });
  await page.route(path, async (route) => {
    await release;
    await route.fulfill(path.endsWith("/runs")
      ? { json: { id: "old-trial" } }
      : { status: 409, json: { error: "Previous group error" } });
  });
}

async function switchWorkflowGroup(page: Page) {
  await page.route("**/api/live-workflows/groups/2", async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json() as YpWorkflowSnapshot;
    snapshot.workspace.groupId = 2;
    snapshot.workspace.id = "22222222-2222-4222-8222-222222222222";
    snapshot.assistantName = "Group Two";
    await route.fulfill({ response, json: snapshot });
  });
  await page.locator("yp-live-workflow").evaluate((element) => {
    (element as unknown as { groupId: number }).groupId = 2;
  });
  await expect(page.getByRole("button", { name: "Validate Group Two changes" })).toBeVisible();
}

for (const operation of ["pause", "validate"] as const) {
  test(`switching workflow groups isolates a pending ${operation} and its late error`, async ({ page }) => {
    const button = operation === "pause"
      ? page.getByRole("region", { name: "Run status" }).getByRole("button", { name: "pause", exact: true })
      : page.getByRole("button", { name: /^Validate .* changes$/ });
    const path = operation === "pause" ? "runs/*/pause" : "validate";
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const oldPath = `**/groups/1/${path}`;
    const newPath = `**/groups/2/${path}`;
    await holdGroupRequest(page, oldPath, first.promise);
    await page.route(newPath, async (route) => {
      await second.promise;
      await route.fulfill({ json: {} });
    });
    try {
      const original = page.waitForRequest(oldPath);
      await button.click();
      const pending = await original;
      await expect(button).toBeDisabled();
      await switchWorkflowGroup(page);
      await expect(button).toBeEnabled();
      const next = page.waitForRequest(newPath);
      await button.click();
      await next;
      const finished = finishResponse(page, pending);
      first.resolve();
      await finished;
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(button).toBeDisabled();
      second.resolve();
      await expect(button).toBeEnabled();
    } finally {
      first.resolve();
      second.resolve();
    }
  });
}

test("switching workflow groups discards a pending trial draft before it can start", async ({ page, request }) => {
  await request.post("/__fixture/complete");
  await page.reload();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select jobs.csv" }).check();
  const path = "**/groups/1/runs";
  const reply = Promise.withResolvers<void>();
  const starts: string[] = [];
  await holdGroupRequest(page, path, reply.promise);
  await page.route("**/runs/*/start", async (route) => {
    starts.push(route.request().url());
    await route.fulfill({ json: {} });
  });
  try {
    const original = page.waitForRequest(path);
    await page.getByRole("button", { name: /Run \d+-record trial/ }).click();
    const pending = await original;
    await switchWorkflowGroup(page);
    await expect(page.getByRole("button", { name: "Validate Group Two changes" })).toBeEnabled();
    const finished = finishResponse(page, pending);
    reply.resolve();
    await finished;
    expect(starts).toEqual([]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally {
    reply.resolve();
  }
});

for (const outcome of ["recovery", "decline"] as const) {
  test(`a batched resume ${outcome} releases a stalled request without an execution change`, async ({ page, request }) => {
    const bar = page.getByRole("region", { name: "Run status" });
    const resume = page.getByRole("button", { name: "Approve allowance and resume" });
    await bar.getByRole("button", { name: "pause", exact: true }).click();
    await expect(resume).toBeEnabled();
    const reply = Promise.withResolvers<void>();
    const path = "**/runs/*/resume";
    await page.route(path, async (route) => {
      const { resumeRequestId } = route.request().postDataJSON();
      await request.post("/__fixture/resume-stopped", { data: { declined: outcome === "decline", resumeRequestId } });
      await reply.promise;
      await route.fulfill({ status: 409, json: { error: "Late resume reply" } });
    });
    try {
      const original = page.waitForRequest(path);
      await resume.click();
      const pending = await original;
      await expect(resume).toBeDisabled();
      await expect(resume).toBeEnabled();
      await expect(bar).toContainText("paused");
      const finished = finishResponse(page, pending);
      reply.resolve();
      await finished;
      await expect(page.getByRole("alert")).toHaveCount(0);
    } finally {
      reply.resolve();
    }
  });
}

for (const outcome of ["recovery", "decline", "legacy recovery"] as const) {
  test(`another tab's resume ${outcome} cannot release a delayed resume POST`, async ({ page, request }) => {
    const bar = page.getByRole("region", { name: "Run status" });
    const resume = page.getByRole("button", { name: "Approve allowance and resume" });
    await bar.getByRole("button", { name: "pause", exact: true }).click();
    await expect(resume).toBeEnabled();
    const dispatch = Promise.withResolvers<void>();
    const path = "**/runs/*/resume";
    await page.route(path, async (route) => {
      await dispatch.promise;
      await route.fulfill({ status: 409, json: { error: "Unable to dispatch this resume" } });
    });
    try {
      const pending = page.waitForRequest(path);
      await resume.click();
      await pending;
      // A different attempt stopped before this request reached the API.
      await request.post("/__fixture/resume-stopped", { data: {
        declined: outcome === "decline",
        resumeRequestId: outcome === "legacy recovery" ? undefined : "ba245ab9-fbdd-453d-997a-44fdb1464011",
      } });
      const { snapshot } = await (await request.get("/__fixture")).json();
      await expect.poll(() => page.locator("yp-live-workflow").evaluate((element) => {
        const workflow = element as unknown as {
          cursor: number; snapshot: YpWorkflowSnapshot;
        };
        return Math.min(workflow.cursor, workflow.snapshot.workspace.nextEvent);
      })).toBeGreaterThanOrEqual(snapshot.workspace.nextEvent);
      await expect(resume).toBeDisabled();
      dispatch.resolve();
      await expect(page.getByRole("alert")).toContainText("Unable to dispatch this resume");
      await expect(resume).toBeEnabled();
    } finally {
      dispatch.resolve();
    }
  });
}

for (const [phase, allowance] of [
  ["checkpoint", workflowCommandTimeoutMs],
  ["rebuild", workflowPreparationTimeoutMs],
  ["queued rebuild", 2 * workflowPreparationTimeoutMs],
] as const) {
  test(`an untagged ${phase} resume has a bounded wait after a confirmed pause`, async ({ page, request }) => {
    await page.clock.install();
    const bar = page.getByRole("region", { name: "Run status" });
    const resume = page.getByRole("button", { name: "Approve allowance and resume" });
    const validate = page.getByRole("button", { name: /^Validate .* changes$/ });
    const group = "**/api/live-workflows/groups/1";
    let submissions = 0;
    if (phase !== "checkpoint") await page.route(group, async (route) => {
      const response = await route.fetch();
      const snapshot = await response.json() as YpWorkflowSnapshot;
      const active = snapshot.runs.find((r) => r.id === snapshot.workspace.activeRunId)!;
      if (!submissions && active.status === "paused") {
        active.preparationInterrupted = true;
        active.pauseUnconfirmed = phase === "queued rebuild";
      }
      await route.fulfill({ response, json: snapshot });
    });
    await bar.getByRole("button", { name: "pause", exact: true }).click();
    await expect(resume).toBeEnabled();
    const reply = Promise.withResolvers<void>();
    const path = "**/runs/*/resume";
    await page.route(path, async (route) => {
      submissions++;
      // The older API commits the resume and emits only its run ID.
      const body = route.request().postDataJSON();
      delete body.resumeRequestId;
      const response = await route.fetch({ postData: body });
      await reply.promise;
      await route.fulfill({ response });
    });
    try {
      const post = page.waitForRequest(path);
      await resume.click();
      await expect(bar).toContainText("running");
      await request.post((await post).url().replace(/resume$/, "pause"));
      await expect(bar).toContainText("paused");
      // Unidentified events cannot prove this tab submitted the resume.
      await page.clock.fastForward(allowance - 5_000);
      await expect(resume).toBeDisabled();
      await Promise.all([
        page.waitForResponse(group, { timeout: 5_000 }),
        page.clock.fastForward(35_000),
      ]);
      await expect(validate).toBeEnabled();
      await expect(resume).toBeEnabled();
      await expect(page.getByRole("alert")).toContainText("Resume confirmation timed out");
      expect(submissions).toBe(1);
    } finally {
      reply.resolve();
    }
  });
}

test("a confirmed pause frees a hanging resume without its reply clearing the next launch", async ({ page }) => {
  const bar = page.getByRole("region", { name: "Run status" });
  const pause = bar.getByRole("button", { name: "pause", exact: true });
  const resume = page.getByRole("button", { name: "Approve allowance and resume" });
  const validate = page.getByRole("button", { name: /^Validate .* changes$/ });
  await pause.click();
  await expect(resume).toBeEnabled();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  let calls = 0;
  const path = "**/runs/*/resume";
  await page.route(path, async (route) => {
    const attempt = ++calls;
    const response = await route.fetch();
    if (attempt === 1) {
      await first.promise;
      await route.fulfill({ status: 409, json: { error: "Superseded resume" } });
    } else {
      await second.promise;
      await route.fulfill({ response });
    }
  });
  try {
    const original = page.waitForRequest(path);
    await resume.click();
    await expect(bar).toContainText("running");
    await pause.click();
    await expect(bar).toContainText("paused");
    await expect(resume).toBeEnabled();
    await resume.click();
    await expect(bar).toContainText("running");
    await expect(validate).toBeDisabled();
    const rejected = finishResponse(page, await original);
    first.resolve();
    await rejected;
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(validate).toBeDisabled();
    second.resolve();
    await expect(validate).toBeEnabled();
    await expect(bar).toContainText("running");
    expect(calls).toBe(2);
  } finally {
    first.resolve();
    second.resolve();
  }
});

test("a failed pause and refresh keep separate errors and allow a read-only retry", async ({ page }) => {
  const bar = page.getByRole("region", { name: "Run status" });
  let pauses = 0;
  let failRead = false;
  await page.route("**/runs/*/pause", async (route) => {
    pauses++;
    await route.fetch();
    failRead = true;
    await route.fulfill({ status: 503, json: { error: "Pause acknowledgement lost" } });
  });
  await page.route("**/api/live-workflows/groups/1", (route) => failRead
    ? route.fulfill({ status: 503, json: { error: "Status refresh failed" } })
    : route.continue());
  await bar.getByRole("button", { name: "pause", exact: true }).click();
  const actionError = page.getByRole("alert").filter({ hasText: "Pause acknowledgement lost" });
  const refreshError = page.getByRole("alert").filter({ hasText: "Status refresh failed" });
  await expect(actionError).toBeVisible();
  await expect(refreshError).toBeVisible();
  await expect(bar).toContainText("running");
  failRead = false;
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(bar).toContainText("paused");
  await expect(refreshError).toHaveCount(0);
  await expect(actionError).toBeVisible();
  expect(pauses).toBe(1);
});

test("a stale running snapshot cannot clear a failed completion refresh", async ({ page, request }) => {
  const bar = page.getByRole("region", { name: "Run status" });
  const alert = page.getByRole("alert");
  const captured = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let held = false;
  let failing = true;
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    if (!held) {
      held = true;
      const response = await route.fetch();
      captured.resolve();
      await release.promise;
      return route.fulfill({ response });
    }
    if (failing) return route.fulfill({ status: 503, json: { error: "Could not refresh completed run" } });
    return route.continue();
  });
  const delayed = page.locator("yp-live-workflow").evaluate((element) =>
    (element as unknown as { refresh(): Promise<void> }).refresh());
  try {
    await captured.promise;
    await request.post("/__fixture/complete");
    await expect(alert).toContainText("Could not refresh completed run");
    release.resolve();
    await delayed;
    await expect(bar).toContainText("running");
    await expect(alert).toContainText("Could not refresh completed run");
    failing = false;
    await page.getByRole("button", { name: "Retry refresh" }).click();
    await expect(bar).toContainText("completed");
    await expect(alert).toHaveCount(0);
  } finally {
    release.resolve();
    await delayed;
  }
});

for (const outcome of ["fails", "returns an older cursor"] as const) {
  test(`a delayed final snapshot wins when an overlapping refresh ${outcome}`, async ({ page, request }) => {
    const bar = page.getByRole("region", { name: "Run status" });
    const { snapshot: previous } = await (await request.get("/__fixture")).json();
    const captured = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let held = false;
    await page.route("**/api/live-workflows/groups/1", async (route) => {
      if (!held) {
        const response = await route.fetch();
        const snapshot = await response.json() as YpWorkflowSnapshot;
        if (snapshot.workspace.activeRunId) return route.fulfill({ response });
        held = true;
        captured.resolve();
        await release.promise;
        return route.fulfill({ response });
      }
      await route.fulfill(outcome === "fails"
        ? { status: 503, json: { error: "Temporary refresh failure" } }
        : { json: previous });
    });
    try {
      await request.post("/__fixture/complete");
      await captured.promise;
      await page.locator("yp-live-workflow").evaluate((element) =>
        (element as unknown as { refresh(): Promise<void> }).refresh());
      if (outcome === "fails") await expect(page.getByRole("alert")).toContainText("Temporary refresh failure");
      await expect(bar).toContainText("running");
      release.resolve();
      await expect(bar).toContainText("completed");
      await expect(page.getByRole("alert")).toHaveCount(0);
    } finally {
      release.resolve();
    }
  });
}

for (const stop of ["pause", "cancel"] as const) {
  test(`a stale launch snapshot cannot overwrite a successful ${stop}`, async ({ page }) => {
    const bar = page.getByRole("region", { name: "Run status" });
    const pause = bar.getByRole("button", { name: "pause", exact: true });
    const resume = page.getByRole("button", { name: "Approve allowance and resume" });
    await pause.click();
    await expect(resume).toBeEnabled();
    const captured = Promise.withResolvers<Request>();
    const release = Promise.withResolvers<void>();
    let held = false;
    await page.route("**/api/live-workflows/groups/1", async (route) => {
      const response = await route.fetch();
      const snapshot = (await response.json()) as YpWorkflowSnapshot;
      const active = snapshot.runs.find((run) => run.id === snapshot.workspace.activeRunId);
      if (!held && active?.status === "running") {
        held = true;
        captured.resolve(route.request());
        await release.promise;
      }
      await route.fulfill({ response });
    });
    try {
      await resume.click();
      const request = await captured.promise;
      // The live event refresh exposes the stop controls while the launch GET is delayed.
      await expect(pause).toBeEnabled();
      if (stop === "cancel") page.once("dialog", (dialog) => dialog.accept());
      await bar.getByRole("button", { name: stop, exact: true }).click();
      const expected = stop === "pause" ? "paused" : "cancelled";
      await expect(bar).toContainText(expected);
      await expect(page.getByRole("button", { name: /^Validate .* changes$/ })).toBeEnabled();
      const stale = finishResponse(page, request);
      release.resolve();
      await stale;
      await expect(bar).toContainText(expected);
      await expect(pause).toHaveCount(0);
    } finally {
      release.resolve();
    }
  });
}
test("a deferred completion allows a stop retry and prevents a second resume", async ({ page }) => {
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const active = snapshot.runs.find((run) => run.id === snapshot.workspace.activeRunId)!;
    if (active.pauseUnconfirmed === false) {
      active.status = "completed";
      snapshot.workspace.activeRunId = null;
    } else {
      active.status = "paused";
      active.pauseUnconfirmed = true;
      active.completionPendingStop = true;
    }
    await route.fulfill({ response, json: snapshot });
  });
  await page.reload();
  const bar = page.getByRole("region", { name: "Run status" });
  const retry = bar.getByRole("button", { name: "Retry pause" });
  await expect(retry).toBeEnabled();
  await expect(bar.getByRole("button", { name: "Review allowance" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Approve allowance and resume" })).toHaveCount(0);
  await retry.click();
  await expect(bar).toContainText("completed");
  await expect(retry).toHaveCount(0);
});
test("a spending pause keeps the VM stop available until confirmed", async ({ page, request }) => {
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const active = snapshot.runs.find((run) => run.id === snapshot.workspace.activeRunId)!;
    // A cap, unknown charge or revoked connector pauses spending without a VM command.
    active.status = "paused";
    active.error = "The next request would exceed a spending limit.";
    await route.fulfill({ response, json: snapshot });
  });
  await page.reload();
  const bar = page.getByRole("region", { name: "Run status" });
  const stop = bar.getByRole("button", { name: "Stop processing", exact: true });
  const activity = page.getByRole("region", { name: "Agent activity" });
  await expect(stop).toBeEnabled();
  await expect(activity).toContainText("Spending is paused");
  await expect(activity).not.toContainText("Processing is paused.");
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(activity).toContainText("Processing is paused.");
  await page.reload();
  await expect(bar.getByRole("button", { name: "Review allowance" })).toBeVisible();
  await expect(stop).toHaveCount(0);
  const { requests } = await (await request.get("/__fixture")).json();
  expect(requests.filter((r: { url: string }) => /\/(pause|resume|cancel)$/.test(r.url))
    .map((r: { url: string }) => r.url.split("/").pop())).toEqual(["pause"]);
});
test("operators can retry an unconfirmed pause after reload without resuming", async ({ page, request }) => {
  let attempts = 0;
  await page.route("**/runs/*/pause", async (route) => {
    attempts++;
    const response = await route.fetch();
    if (attempts === 1)
      return route.fulfill({ status: 503, json: { error: "No VM acknowledgement" } });
    await route.fulfill({ response });
  });
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const active = snapshot.runs.find((run) => run.id === snapshot.workspace.activeRunId)!;
    if (attempts === 1) active.pauseUnconfirmed = true;
    await route.fulfill({ response, json: snapshot });
  });
  const bar = page.getByRole("region", { name: "Run status" });
  const retry = bar.getByRole("button", { name: "Retry pause" });
  await bar.getByRole("button", { name: "pause", exact: true }).click();
  await expect(retry).toBeEnabled();
  await page.reload();
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Review allowance" })).toBeVisible();
  const { requests } = await (await request.get("/__fixture")).json();
  expect(requests.filter((r: { url: string }) => /\/(pause|resume|cancel)$/.test(r.url))
    .map((r: { url: string }) => r.url.split("/").pop())).toEqual(["pause", "pause"]);
});
test("a declined resume shows the latest exit reason and waits for an explicit retry", async ({ page }) => {
  let attempts = 0;
  await page.route("**/runs/*/resume", async (route) => {
    if (++attempts > 1) return route.fallback();
    await route.fulfill({
      status: 409,
      json: { code: "resume_declined", error: "The run did not resume." },
    });
  });
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const active = snapshot.runs.find((run) => run.id === snapshot.workspace.activeRunId)!;
    if (attempts === 1) active.error = "Previous execution failed";
    await route.fulfill({ response, json: snapshot });
  });
  const bar = page.getByRole("region", { name: "Run status" });
  const resume = page.getByRole("button", { name: "Approve allowance and resume" });
  await bar.getByRole("button", { name: "pause", exact: true }).click();
  await resume.click();
  await expect(page.getByRole("alert")).toContainText("The run did not resume.");
  await expect(page.getByText("Previous execution failed", { exact: true })).toBeVisible();
  await expect(bar).toContainText("paused");
  expect(attempts).toBe(1);
  await resume.click();
  await expect(bar).toContainText("running");
  await expect(page.getByText("Previous execution failed", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(attempts).toBe(2);
});
test("only the operator can retry a timed-out cancellation until the run releases the workspace", async ({ page }) => {
  let attempts = 0;
  let member = false;
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const active = snapshot.runs.find((run) => run.id === snapshot.workspace.activeRunId)!;
    active.status = attempts ? "cancelled" : "queued";
    if (attempts > 1) snapshot.workspace.activeRunId = null;
    if (member) snapshot.permissions = { userId: 20, admin: false, operate: false };
    await route.fulfill({ response, json: snapshot });
  });
  await page.route("**/runs/*/cancel", async (route) => {
    attempts++;
    await route.fulfill(attempts === 1
      ? { status: 504, json: { error: "VM command timed out" } }
      : { json: { ok: true } });
  });
  await page.reload();
  const bar = page.getByRole("region", { name: "Run status" });
  const retry = bar.getByRole("button", { name: "Retry cancellation" });
  await expect(bar).toContainText("queued");
  page.once("dialog", (dialog) => dialog.accept());
  await bar.getByRole("button", { name: "cancel", exact: true }).click();
  await expect(retry).toBeEnabled();
  await expect(bar.getByRole("button")).toHaveCount(1);
  const waiting = page.getByText("Waiting for the VM to confirm cancellation", { exact: false });
  await expect(waiting).toBeVisible();
  await expect(page.getByRole("region", { name: "Agent activity" }))
    .not.toContainText("Processing has stopped");
  member = true;
  await page.reload();
  await expect(bar).toContainText("cancelled");
  await expect(retry).toHaveCount(0);
  member = false;
  await page.reload();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select jobs.csv" }).check();
  const estimate = page.getByRole("button", { name: "Estimate full run" });
  await expect(estimate).toBeDisabled();
  await retry.click();
  await expect(estimate).toBeEnabled();
  await expect(bar).toContainText("cancelled");
  await expect(waiting).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  expect(attempts).toBe(2);
});
test("reopening a bulk estimate shows the frozen version despite a newer file selection", async ({
  page, request,
}) => {
  await request.post("/__fixture/complete");
  await page.reload();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  const files = page.locator(".files tbody tr").filter({ hasText: "jobs.csv" });
  await files.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Estimate full run" }).click();
  const summary = page.locator(".estimate");
  await expect(summary).toContainText("jobs.csv");
  await page.locator("input[type=file]").setInputFiles({
    name: "jobs.csv", mimeType: "text/csv", buffer: Buffer.from("title\nEngineer\n"),
  });
  await expect(files).toHaveCount(2);
  const version = (v: number) => files.filter({
    has: page.getByRole("cell", { name: String(v), exact: true }),
  }).getByRole("checkbox");
  await version(1).uncheck();
  await expect(version(2)).toBeChecked();
  await expect(summary).toHaveCount(0);
  await page.getByRole("button", { name: "Agents", exact: true }).click();
  await page.getByRole("combobox", { name: "Display", exact: true })
    .selectOption("33333333-3333-4333-8333-333333333333");
  await expect(summary).toContainText("jobs.csv (version 1)");
  await expect(summary).not.toContainText("jobs.csv (version 2)");
});
test("explicit bulk approval, pause and allowance-controlled resume", async ({
  page,
  request,
}) => {
  await request.post("/__fixture/complete");
  await page.reload();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await page.locator("input[type=file]").setInputFiles({
    name: "bulk.json",
    mimeType: "application/json",
    buffer: Buffer.from('[{"id":"one"}]'),
  });
  await page.getByRole("button", { name: "Estimate full run" }).click();
  await expect(page.locator(".estimate")).toContainText("bulk.json");
  const input = page.getByRole("checkbox", { name: "Select bulk.json" });
  await input.uncheck();
  await expect(page.locator(".estimate")).toHaveCount(0);
  await input.check();
  await page.getByRole("button", { name: "Estimate full run" }).click();
  await page
    .getByLabel("Maximum approved spend (USD)", { exact: true })
    .fill("1.25");
  await page
    .getByRole("button", { name: "Approve and start this revision" })
    .click();
  const bar = page.getByRole("region", { name: "Run status" });
  const confirmation = page.waitForEvent("dialog");
  const cancel = bar.getByRole("button", { name: "cancel", exact: true }).click();
  const dialog = await confirmation;
  expect(dialog.message()).toContain("cannot be resumed");
  await dialog.dismiss();
  await cancel;
  await bar.getByRole("button", { name: "pause", exact: true }).click();
  await bar.getByRole("button", { name: "Review allowance" }).click();
  const cap = page.getByLabel("Approved total run cap (USD)", { exact: true });
  await expect(cap).toBeFocused();
  await cap.fill("2.50");
  await page
    .getByRole("button", { name: "Approve allowance and resume" })
    .click();
  await expect(page.getByText("bulk · running", { exact: true })).toBeVisible();
  const { requests } = await (await request.get("/__fixture")).json();
  expect(requests.some((r: { url: string }) => r.url.endsWith("/cancel"))).toBe(false);
  expect(
    requests.find((r: any) => r.url.endsWith("/start")).body.budgetMicros,
  ).toBe(1_250_000);
  expect(
    requests.find((r: any) => r.url.endsWith("/resume")).body.budgetMicros,
  ).toBe(2_500_000);
});
test("Codex questions and event replay after a disconnected stream", async ({
  page,
  request,
}) => {
  await page
    .locator("textarea[name=message]")
    .fill("Plan a fixture experiment");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page
    .getByLabel("Which jurisdiction should this trial use?")
    .fill("New Jersey");
  await page.getByRole("button", { name: "Send answers" }).click();
  await expect(
    page.getByText("Skills First Assistant needs your input", { exact: true }),
  ).toHaveCount(0);
  await request.post("/__fixture/reconnect");
  await expect(
    page.getByText("Reconnected fixture update", { exact: true }),
  ).toHaveCount(1);
});
test("completed Codex messages ignore late deltas during live delivery and history replay", async ({
  page,
  request,
}) => {
  await request.post("/__fixture/late-message");
  const reply = page.getByText("The trial is ready for review.", {
    exact: true,
  });
  await expect(reply).toHaveCount(1);
  await page.reload();
  await expect(reply).toHaveCount(1);
  await expect(
    page.getByText("The trial is ready for review.is ready for review.", {
      exact: true,
    }),
  ).toHaveCount(0);
});
test("members can review results but cannot operate or approve connections", async ({
  page,
  request,
}) => {
  await request.post("/__fixture/member");
  await page.reload();
  await page
    .locator("yp-live-workflow-graph")
    .getByRole("group", { name: "Live workflow agents and data connections" })
    .getByRole("button", { name: "Analyze requirements", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Analyze requirements",
    exact: true,
  });
  await expect(
    dialog.getByRole("combobox", { name: "Processing model", exact: true }),
  ).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Edit current draft", exact: true }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Save agent settings", exact: true }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close agent settings" }).click();
  await expect(
    page.getByRole("button", { name: "Settings", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Approve connection", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Waiting for an administrator to review."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Run .*record trial/ }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Results", exact: true }).click();
  await expect(
    page.locator("yp-live-workflow-results").getByText("25 matching results"),
  ).toBeVisible();
});

test("phone navigation, draft messages and workspace panels fit the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const views = page.getByRole("navigation", { name: "Workflow views" });
  await expect(views).toBeInViewport({ ratio: 1 });
  const composer = page.getByLabel("Message Skills First Assistant");
  await expect(composer).toBeHidden();
  await page.getByRole("button", { name: "Show chat" }).click();
  await composer.fill("Unsent draft");
  await page.getByRole("button", { name: "Hide chat" }).click();
  for (const name of ["Agents", "Data", "Results", "Usage", "Settings"]) {
    const button = views.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-current", "page");
    if (name === "Results") {
      await page.getByLabel("Compare with").selectOption({ index: 1 });
      await expect(page.getByText("25 matching results")).toBeVisible();
    }
    if (name === "Settings")
      await expect(page.getByText("Save workflow settings")).toBeVisible();
    expect(
      await page
        .locator("html")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      name,
    ).toBeLessThanOrEqual(0);
  }
  await page.getByRole("button", { name: "Show chat" }).click();
  await expect(composer).toHaveValue("Unsent draft");
});

test("chat follows new replies unless reading history and preserves the next draft on send", async ({
  page,
  request,
}) => {
  const history = page.getByRole("log", { name: "Conversation" });
  const reply = Array.from({ length: 42 }, (_, i) => `Paragraph ${i}`).join(
    "\n\n",
  );
  await request.post("/__fixture/chat-message", { data: { text: reply } });
  await expect(
    history.getByText("Paragraph 41", { exact: true }),
  ).toBeInViewport();
  await history.evaluate((el) => {
    el.scrollTop = 0;
  });
  const jump = page.getByRole("button", { name: /Jump to latest/ });
  await expect(jump).toBeVisible();
  await request.post("/__fixture/chat-message", {
    data: { text: reply + "\n\nUpdated reply" },
  });
  await expect(history).toContainText("Updated reply");
  await expect(history.getByText("Updated reply")).not.toBeInViewport();
  await jump.click();
  await expect(history.getByText("Updated reply")).toBeInViewport();
  const composer = page.getByLabel("Message Skills First Assistant");
  await page.route("**/groups/1/chat", async (route) => {
    await composer.fill("Next message");
    await route.continue();
  });
  await composer.fill("Check qualifications");
  await composer.press("Control+Enter");
  await expect(
    history.getByText("Check qualifications", { exact: true }),
  ).toBeVisible();
  await expect(composer).toHaveValue("Next message");
});

test("results offer only the selected run's output files and identify the rewrite sheet", async ({
  page,
}) => {
  await page.route("**/api/live-workflows/groups/1", async (route) => {
    const response = await route.fetch();
    const snapshot = (await response.json()) as YpWorkflowSnapshot;
    const [run, other] = snapshot.runs;
    const output = (
      id: string,
      name: string,
      runId = run.id,
    ): YpWorkflowAsset => ({
      ...snapshot.assets[0],
      id,
      name: runId + "-" + name,
      source: "artifact",
      artifactRunId: runId,
    });
    const part = { runId: run.id, nodeId: "export", part: 0 };
    snapshot.assets.push(
      output("sheet", "skills-first-0001.xlsx"),
      output("report", "skills-first-0001.md"),
      { ...output("summary", ""), name: "summary.csv" },
      { ...output("misleading", "nested.csv"), artifactRunId: other.id },
      // An old nested path may have retained another run's prefix after basename().
      { ...output("legacy", "unverified.csv"), artifactRunId: undefined },
      output("other", "other-run.csv", other.id),
      { ...output("upload", "upload.csv"), source: "upload" },
      { ...output("internal", "stage.json"), stagePart: { ...part, parts: 1 } },
      { ...output("rows", "results.json"), resultSet: { ...part, count: 1 } },
    );
    await route.fulfill({ response, json: snapshot });
  });
  await page.reload();
  await page.getByRole("button", { name: "Results", exact: true }).click();
  const panel = page.locator("yp-live-workflow-results");
  await panel.getByText("Download files from this run (3)").click();
  await expect(panel.getByText("Documents", { exact: true })).toBeVisible();
  const links = panel.locator("a[download]");
  await expect(links).toHaveText([
    "skills-first-0001.md",
    "skills-first-0001.xlsx",
    "summary.csv",
  ]);
  await expect(links.nth(1)).toHaveAttribute(
    "href",
    "/api/live-workflows/groups/1/assets/sheet",
  );
  await panel.getByLabel("Result run").selectOption({ index: 1 });
  await expect(links).toHaveCount(2);
  await expect(links.filter({ hasText: "other-run.csv" })).toHaveCount(1);
  await expect(links.filter({ hasText: "nested.csv" })).toHaveAttribute(
    "href", "/api/live-workflows/groups/1/assets/misleading",
  );
  await expect(
    page.getByRole("button", { name: "View active run" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Data", exact: true }).click();
  await expect(page.locator('.files a[download][href$="/assets/legacy"]')).toHaveText(/-unverified\.csv$/);
});
