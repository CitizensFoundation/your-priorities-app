import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser, Page } from "puppeteer-core";
import type { AoiSurvey } from "../../src/allOurIdeas/aoi-survey.js";
import type { AoiSurveyVoting } from "../../src/allOurIdeas/survey/aoi-survey-voting.js";
import type { YpFileUpload } from "../../src/yp-file-upload/yp-file-upload.js";
import type { YpMediaRecorder } from "../../src/yp-media-recorder/yp-media-recorder.js";
import type { YpPostEdit } from "../../src/yp-post/yp-post-edit.js";
import type { YpPostPoints } from "../../src/yp-post/yp-post-points.js";
import type { YpPostActions } from "../../src/yp-post/yp-post-actions.js";
import type { YpPostsList } from "../../src/yp-post/yp-posts-list.js";
import type { YpSurveyGroup } from "../../src/yp-survey/yp-survey-group.js";
import type { YpLogin } from "../../src/yp-user/yp-login.js";
import type { YpGroup } from "../../src/yp-collection/yp-group.js";
import { pathToFileURL } from "node:url";
import { capture, captured, firefox, launchBrowser, openFixture } from "./browser.ts";
import { writeReview } from "./gallery.ts";

let firstVote = 0;
let compactVote = 0;

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function fixture(t: TestContext, width?: number, height?: number) {
  const site = await openFixture(browser, width, height);
  t.after(async () => {
    try {
      if (site.errors.length) {
        t.diagnostic(site.logs.slice(-10).join("\n"));
        await capture(site.page, "failure-" + t.name.replace(/[^a-z0-9]+/gi, "-"));
      }
      assert.deepEqual(site.errors, [], "Unexpected uncaught page errors");
    } finally {
      await site.dispose();
    }
  });
  return site;
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
}

async function checkScreen(page: Page, name: string) {
  await settle(page);
  await capture(page, name);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 1, name + " overflows horizontally by " + overflow + "px");
  const separated = await page.evaluate(() => window.findYP(".stat")
    .filter(item => item.checkVisibility() && item.querySelector(".stats-text"))
    .some(item => {
      const icon = item.querySelector("md-icon")!.getBoundingClientRect();
      const count = item.querySelector(".stats-text")!.getBoundingClientRect();
      return icon.bottom < count.top || count.bottom < icon.top;
    }));
  assert.equal(separated, false, name + " detached a count from its icon");
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
  const violations = await page.evaluate(async () => {
    const results = await window.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return results.violations.map(v => [v.id, v.nodes.map(n => n.target)]);
  });
  assert.deepEqual(violations, [], name + " accessibility");
  // Auditing hidden controls can start another font load in Firefox.
  await settle(page);
}

async function waitFor(page: Page, selector: string) {
  await page.waitForFunction(css => !!window.findYP(css).length, {}, selector);
}

async function pendingPreview(page: Page) {
  return page.evaluate(() => window.findYP("dialog[open] li", window.findYP("yp-pending-submissions")[0].shadowRoot!)[0]
    .textContent.replace(/\s+/g, " ").trim());
}

async function scrollToSearch(page: Page) {
  await page.evaluate(() => window.findYP("#searchInput")[0].scrollIntoView({ block: "start" }));
  await waitFor(page, ".up-vote-icon");
  await settle(page);
  assert.ok(await page.evaluate(() =>
    window.findYP("#searchInput")[0].getBoundingClientRect().top >=
    window.findYP(".top-app-bar")[0].getBoundingClientRect().bottom - 1
  ), "The fixed toolbar must leave the whole search field visible");
  assert.ok(await page.evaluate(() => {
    const header = window.findYP("yp-top-app-bar")[0];
    const target = (header.getRootNode() as ShadowRoot).elementFromPoint(64, 20);
    return !!target && header.contains(target);
  }), "Scrolled content must stay behind the toolbar");
}

async function click(page: Page, selector: string, host?: string) {
  await page.waitForFunction((css, tag) => {
    const root = tag ? window.findYP(tag)[0]?.shadowRoot : document;
    return root && window.findYP(css, root).some(node => node.checkVisibility() && !node.hasAttribute("disabled"));
  }, {}, selector, host);
  await page.evaluate((css, tag) => {
    const root = tag ? window.findYP(tag)[0].shadowRoot! : document;
    window.findYP(css, root).find(node => node.checkVisibility() && !node.hasAttribute("disabled"))!.click();
  }, selector, host);
}

async function signedIn(page: Page) {
  await page.waitForFunction(() => window.appUser?.loggedIn() && window.appUser.user?.id === 7);
}

test("mobile group loads only the initial chunks and opens the first idea from the keyboard", async t => {
  const site = await fixture(t);
  const { page } = site;
  await site.go("/group/1", ".up-vote-icon");
  await checkScreen(page, "mobile");
  const layout = await page.evaluate(() => {
    const box = (css: string) => window.findYP(css)[0].getBoundingClientRect();
    return {
      top: box(".up-vote-icon").top,
      button: box("yp-post-card-add").top,
      heading: box("yp-group-header").top,
      search: box("#searchInput").top,
      sort: box("#mainListMenu").top,
      scripts: performance.getEntriesByType("resource")
        .filter(entry => entry.name.endsWith(".js")).map(entry => new URL(entry.name).pathname.slice(1)),
      fonts: [...document.fonts].filter(font => font.status === "loaded").map(font => font.family),
    };
  });
  assert.ok(layout.top > layout.search && layout.top < 680, "First vote should fit comfortably on screen");
  assert.ok(layout.button > layout.heading + 80 && layout.button < layout.search);
  assert.ok(Math.abs(layout.search - layout.sort) < 2);
  assert.ok(layout.fonts.some(name => name.includes("Material Symbols Outlined")));
  const report = JSON.parse(readFileSync("test-results/production/size.json", "utf8"));
  assert.deepEqual(layout.scripts.sort(), Object.keys(report.initial).sort());
  firstVote = layout.top;
  t.diagnostic("First vote at " + layout.top + " CSS pixels on 390 × 844");
  await page.evaluate(() => window.findYP("#mainArea")[0].focus());
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => window.findYP(".up-vote-icon")[0].matches(":focus-within")), true);
  await page.keyboard.down("Shift");
  await page.keyboard.press("Tab");
  await page.keyboard.up("Shift");
  await page.keyboard.press("Enter");
  await waitFor(page, "yp-post-header");
  assert.ok(new URL(page.url()).pathname.startsWith("/post/41"));
  await checkScreen(page, "detail");
  await page.evaluate(() => {
    const points = window.findYP("yp-post-points")[0];
    const editor = window.findYP("md-filled-text-field", points.shadowRoot!).find(el => el.checkVisibility());
    if (!editor) throw new Error("Missing debate editor");
    editor.focus();
  });
  await page.keyboard.press("ArrowRight");
  await settle(page);
  assert.ok(new URL(page.url()).pathname.startsWith("/post/41"));
  await click(page, ".rightArrowNavigationButton");
  await page.waitForFunction(() => location.pathname.startsWith("/post/42") &&
    window.findYP(".postPositionCounter").some(n => n.textContent.trim() === "2 / 3"));
  await click(page, ".leftArrowNavigationButton");
  await page.waitForFunction(() => location.pathname.startsWith("/post/41") &&
    window.findYP(".postPositionCounter").some(n => n.textContent.trim() === "1 / 3"));
});

test("idea navigation leaves the debate editor clear from phone to desktop", async t => {
  const { page, go } = await fixture(t, 320, 844);
  await go("/group/1", ".up-vote-icon");
  await click(page, "#mainArea");
  await waitFor(page, "yp-post-header");
  await waitFor(page, ".rightArrowNavigationButton");
  for (const width of [320, 390, 768, 981, 1280]) {
    await page.setViewport({ width, height: 844 });
    await settle(page);
    const measurements = await page.evaluate(() => {
      const el = (selector: string) => window.findYP(selector).find(n => n.checkVisibility())!;
      const box = (selector: string) => el(selector).getBoundingClientRect();
      const prev = box(".leftArrowNavigationButton");
      const next = box(".rightArrowNavigationButton");
      const title = box(".postTitle");
      const frame = box(".frameContainer");
      const editor = box("yp-post-points");
      const bounds = box(".actionBar");
      const tabs = window.findYP("md-secondary-tab", el("yp-post").shadowRoot!).filter(tab => tab.checkVisibility());
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        count: tabs.length,
        tabsFit: tabs.every(tab => {
          const b = tab.getBoundingClientRect();
          return b.left >= -1 && b.right <= innerWidth + 1;
        }),
        buttonsFit: prev.left >= 0 && next.right <= innerWidth && prev.right < next.left &&
          (innerWidth >= 1216
            ? prev.right < frame.left && next.left > frame.right
            : prev.top >= bounds.top && next.bottom <= bounds.bottom &&
              next.bottom <= title.top && prev.bottom < editor.top),
        plain: el("#postCard").shadowRoot!.querySelector(".plainPost") !== null,
      };
    });
    assert.ok(measurements.overflow <= 1 && measurements.count === 4 && measurements.tabsFit &&
      measurements.buttonsFit && measurements.plain, width + " " + JSON.stringify(measurements));
  }
});

test("compact mobile view keeps the objective, restores counts on demand and respects desktop layout", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  await site.go("/group/1", ".up-vote-icon");
  const layout = () => page.evaluate(() => ({
    first: window.findYP(".up-vote-icon")[0].getBoundingClientRect().top,
    participation: window.findYP("#participation")[0].checkVisibility(),
    objective: window.findYP(".description", window.findYP("yp-group-header")[0].shadowRoot!)[0].checkVisibility(),
    compact: window.findYP("#compactView")[0]?.getAttribute("aria-expanded"),
  }));
  const standard = await layout();
  assert.equal(standard.participation, true);
  const requests = () => state.requests.filter(r => r.url.includes("/posts/")).length;
  const before = requests();
  await page.evaluate(() => window.findYP("#compactView")[0].focus());
  await page.keyboard.press("Space");
  await page.waitForFunction(() => window.findYP("#compactView")[0].getAttribute("aria-expanded") === "false");
  await checkScreen(page, "compact");
  const compact = await layout();
  assert.equal(compact.participation, false);
  assert.equal(compact.objective, true);
  assert.ok(compact.first < standard.first - 60, JSON.stringify({ compact, standard }));
  assert.equal(requests(), before, "density should not refetch ideas");
  compactVote = compact.first;
  t.diagnostic("Compact view first vote at " + compact.first + " CSS pixels on 390 × 844");
  await site.go("/group/1", ".up-vote-icon");
  assert.equal((await layout()).compact, "false");
  await page.setViewport({ width: 1280, height: 980 });
  await page.waitForFunction(() => !window.findYP("#compactView").length);
  await settle(page);
  assert.equal((await layout()).participation, true);
  await page.setViewport({ width: 390, height: 844 });
  await waitFor(page, "#compactView");
  await click(page, "#compactView");
  await settle(page);
  const expanded = await layout();
  assert.equal(expanded.participation, true);
  assert.equal(expanded.compact, "true");
});

test("desktop group aligns its heading, controls and ideas", async t => {
  const site = await fixture(t, 1280, 980);
  await site.go("/group/1", ".up-vote-icon");
  await checkScreen(site.page, "desktop");
  const [heading, search, idea] = await site.page.evaluate(() =>
    [".collection-name", "#searchInput", "#postName"].map(css => window.findYP(css)[0].getBoundingClientRect().left)
  );
  assert.ok(Math.abs(heading - search) < 2 && Math.abs(search - idea) < 2);
});

test("deep links load the editor, emoji picker and post details on demand", async t => {
  const site = await fixture(t);
  site.state.userId = 7;
  const { page } = site;
  await site.go("/group/1/new_post", "#emojiSelectorDescription");
  await checkScreen(page, "new-idea");
  assert.equal(await page.evaluate(() => !!customElements.get("yp-emoji-dialog")), false);
  await click(page, "#trigger", "#emojiSelectorDescription");
  await waitFor(page, "emoji-picker");
  await page.waitForFunction(() => window.findYP(".emoji-menu button.emoji").length > 0);
  await capture(page, "emoji");
  await click(page, ".emoji-menu button.emoji", "emoji-picker");
  await page.waitForFunction(() => window.findYP<HTMLInputElement>("#description")[0]?.value?.length > 0);
  await site.go("/post/41", "yp-post-header");
  assert.equal(await page.evaluate(() => !!customElements.get("yp-post-edit")), false);
  await checkScreen(page, "direct-post");
});

function featurePath(feature: string) {
  const report: { chunks: { name: string; modules: string[] }[] } =
    JSON.parse(readFileSync("test-results/production/size.json", "utf8"));
  const chunk = report.chunks.find(chunk => chunk.modules.some(file => file.endsWith("/" + feature + ".js")));
  assert.ok(chunk, "No chunk for " + feature);
  return "/" + chunk.name;
}

for (const [route, tag] of [
  ["/user/reset_password/", "yp-reset-password"],
  ["/user/accept/invite/", "yp-accept-invite"],
]) {
  test(tag + " opens when the anonymous session check finishes during its download", async t => {
    const { page, state, go } = await fixture(t);
    const login = Promise.withResolvers<void>();
    const dialog = Promise.withResolvers<void>();
    state.holdResponses.set("/api/users/loggedInUser/isloggedin", login.promise);
    state.holdResponses.set(featurePath(tag), dialog.promise);
    try {
      await go(route + "fixture-token");
      await page.waitForFunction(() => window.appDialogs?.loadingDialogOpen);
      assert.equal(await page.evaluate(() => window.appUser.hasCompletedInitialLoginCheck), false);
      login.resolve();
      await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
    } finally {
      login.resolve();
      dialog.resolve();
    }
    await page.waitForFunction(name => window.findYP(name)[0]?.shadowRoot?.querySelector("md-dialog[open]") != null, {}, tag);
    assert.equal(await page.evaluate(name => (window.findYP(name)[0] as HTMLElement & { token: string }).token, tag),
      "fixture-token");
    assert.equal(await page.evaluate(() => window.appDialogs.loadingDialogOpen), false);
  });
}

test("a notification still downloading at sign-out never shows the previous account's message", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  await go("/domain/1", "yp-domain");
  await signedIn(page);
  assert.equal(await page.evaluate(() => !!customElements.get("ac-notification-toast")), false);
  state.userId = 0;
  const delivered = await page.evaluate(async () => {
    let shown = false;
    const loading = window.appDialogs.getDialogAsync("notificationToast", () => { shown = true; });
    window.appUser.removeUserSession();
    await loading;
    return shown;
  });
  assert.ok(state.requestedAssets.includes(featurePath("ac-notification-toast")));
  assert.equal(delivered, false);
  assert.equal(await page.evaluate(() => window.findYP("ac-notification-toast").length), 0);
});

for (const rejection of ["password", "registration"] as const) {
  test(`a rejected ${rejection} keeps the original vote for exactly one successful retry`, async t => {
    const { state, page, go } = await fixture(t);
    const registering = rejection === "registration";
    await go("/group/1", ".up-vote-icon");
    await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
    await click(page, ".up-vote-icon");
    await waitFor(page, "#loginDialog[open]");
    if (registering) {
      await click(page, ".createUserButton", "yp-login");
      await waitFor(page, "#createUserDialog[open]");
    }
    const fields = registering
      ? [["#fullname", "Alex"], ["#regEmail", "alex@example.test"], ["#regPassword", "wrong"]]
      : [["#email", "alex@example.test"], ["#password", "wrong"]];
    await page.evaluate(fields => {
      Object.defineProperty(window, "PasswordCredential", { value: undefined });
      const login = window.findYP<YpLogin>("yp-login")[0];
      for (const [selector, value] of fields) (login.$$(selector) as HTMLInputElement).value = value;
    }, fields);
    const submit = registering ? "#createUserDialog [slot=actions] md-text-button:last-child" : ".loginButton";
    await click(page, submit, "yp-login");
    await waitFor(page, "#dialog[open] .errorText");
    assert.deepEqual(await page.evaluate(registering => [
      window.appUser.loggedIn(), window.appUser.loginForEndorseParams?.postId,
      window.findYP(registering ? "#createUserDialog[open]" : "#loginDialog[open]").length,
      window.findYP("#dialog[open] .errorText")[0].textContent.trim() ===
        window.findYP<YpLogin>("yp-login")[0].t(registering ? "user.alreadyRegisterred" : "user.loginNotAuthorized"),
    ], registering), [false, 41, 1, true]);
    assert.equal(state.requests.some(row => row.url.endsWith("/endorse")), false);

    await click(page, "#errorCloseButton");
    if (registering) {
      await click(page, "#createUserDialog [dialogaction=cancel]", "yp-login");
      await waitFor(page, "#loginDialog[open]");
    }
    state.userId = 7;
    await page.evaluate(() => {
      window.findYP<HTMLInputElement>("#loginDialog #email")[0].value = "alex@example.test";
      window.findYP<HTMLInputElement>("#loginDialog #password")[0].value = "corrected";
    });
    await click(page, ".loginButton", "yp-login");
    await signedIn(page);
    await page.waitForFunction(() => window.appUser.endorsementPostsIndex[41]?.value === 1);
    await settle(page);
    assert.deepEqual(state.requests.filter(row => /^\/api\/users\/(login|register)$/.test(row.url)).map(row => row.url),
      [registering ? "/api/users/register" : "/api/users/login", "/api/users/login"]);
    assert.equal(state.requests.filter(row => row.url.endsWith("/endorse")).length, 1);
    assert.equal(await page.evaluate(() => window.appUser.loginForEndorseParams), null);
  });
}

test("a failed SAML check leaves the login dialog open and defers the action until retry", async t => {
  const { state, page, go } = await fixture(t);
  await go("/group/1", ".up-vote-icon");
  await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
  await page.evaluate(() => window.appUser.loginForNewPost(1, undefined));
  await waitFor(page, "#loginDialog[open]");
  await page.setOfflineMode(true);
  try {
    await page.waitForFunction(() => !navigator.onLine);
    await page.evaluate(() => window.appUser.loginFromSaml());
    assert.deepEqual(await page.evaluate(() => [
      window.appUser.loggedIn(), window.appUser.loginForNewPostGroupId,
      window.findYP("#loginDialog[open]").length, location.pathname,
    ]), [false, 1, 1, "/group/1"]);
  } finally {
    await page.setOfflineMode(false);
  }
  await page.waitForFunction(() => navigator.onLine);
  state.userId = 7;
  await page.evaluate(() => window.appUser.loginFromSaml());
  await signedIn(page);
  await waitFor(page, "yp-post-edit");
  assert.equal(new URL(page.url()).pathname, "/group/1/new_post");
  assert.equal(await page.evaluate(() => window.appUser.loginForNewPostGroupId), null);
});

for (const action of ["dismiss", "retry"]) {
  test(`${action} after a failed sign-in download only resumes an explicitly retried vote`, async t => {
    const { page, state, go } = await fixture(t);
    state.failAssets.add(featurePath("yp-login"));
    await go("/group/1", ".up-vote-icon");
    await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
    await click(page, ".up-vote-icon");
    await waitFor(page, ".retryFeature");
    assert.equal(await page.evaluate(() => window.appUser.loginForEndorseParams?.postId), 41);
    state.failAssets.clear();
    if (action === "dismiss") {
      await click(page, ".loadActions md-text-button:not(.retryFeature)");
      await page.waitForFunction(() => !window.findYP(".retryFeature").length);
      await page.evaluate(() => window.appUser.openUserlogin());
    } else {
      await click(page, ".retryFeature");
    }
    await waitFor(page, "#loginDialog[open]");
    state.userId = 7;
    await page.evaluate(() => window.appUser.loginFromSaml());
    await signedIn(page);
    await waitFor(page, ".up-vote-icon");
    if (action === "retry") {
      await page.waitForFunction(() => window.appUser.endorsementPostsIndex[41]?.value === 1);
    }
    await settle(page);
    assert.equal(state.requests.filter(row => row.url.endsWith("/endorse")).length, action === "retry" ? 1 : 0);
    assert.equal(await page.evaluate(() => window.appUser.loginForEndorseParams), null);
  });
}

for (const action of ["helpfulness", "new idea"]) {
  test(`dismissing a failed login download cancels the ${action} request before a later sign-in`, async t => {
    const { page, state, go, origin } = await fixture(t);
    state.failAssets.add(featurePath("yp-login"));
    if (action === "helpfulness") {
      state.userId = 8;
      const result = await fetch(origin + "/api/points/1", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId: 41, value: 1, content: "A safer crossing for everyone." }),
      });
      assert.equal(result.status, 200);
      state.userId = 0;
      await go("/post/41", ".point-up-vote-icon");
    } else {
      await go("/group/1", ".up-vote-icon");
    }
    await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
    if (action === "helpfulness") await click(page, ".point-up-vote-icon");
    else await page.evaluate(() => window.appUser.loginForNewPost(1, undefined));
    await waitFor(page, ".retryFeature");
    await click(page, ".loadActions md-text-button:not(.retryFeature)");
    await page.waitForFunction(() => !window.findYP(".retryFeature").length);
    state.failAssets.clear();
    await page.evaluate(() => window.appUser.openUserlogin());
    await waitFor(page, "#loginDialog[open]");
    state.userId = 7;
    await page.evaluate(() => window.appUser.loginFromSaml());
    await signedIn(page);
    await settle(page);
    assert.equal(state.requests.filter(row => row.url.endsWith("/pointQuality")).length, 0);
    assert.equal(new URL(page.url()).pathname, action === "helpfulness" ? "/post/41" : "/group/1");
  });
}

for (const failure of [false, true]) {
  test(`Share cancels a vote when it replaces a ${failure ? "failed" : "pending"} login download`, async t => {
    const { page, state, go } = await fixture(t);
    const path = featurePath("yp-login");
    const module = Promise.withResolvers<void>();
    if (failure) state.failAssets.add(path);
    else state.holdResponses.set(path, module.promise);
    await go("/group/1", ".up-vote-icon");
    await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
    try {
      await click(page, ".up-vote-icon");
      if (failure) await waitFor(page, ".retryFeature");
      else await page.waitForFunction(() => window.appDialogs.loadingDialogOpen);
      assert.equal(await page.evaluate(() => window.appUser.loginForEndorseParams?.postId), 41);
      await page.evaluate(() => window.appDialogs.getDialogAsync("shareDialog", () => {}));
      await waitFor(page, "yp-share-menu");
      assert.equal(await page.evaluate(() => window.appUser.loginForEndorseParams), null);
    } finally {
      state.failAssets.clear();
      module.resolve();
    }
    await page.evaluate(() => window.appUser.openUserlogin());
    await waitFor(page, "#loginDialog[open]");
    state.userId = 7;
    await page.evaluate(() => window.appUser.loginFromSaml());
    await signedIn(page);
    await waitFor(page, ".up-vote-icon");
    await settle(page);
    assert.equal(state.requests.filter(r => r.url.endsWith("/endorse")).length, 0);
  });
}

test("closing sign-in cancels the requested vote before a delayed provider response", async t => {
  const { page, state, go } = await fixture(t);
  await go("/group/1", ".up-vote-icon");
  await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
  await click(page, ".up-vote-icon");
  await waitFor(page, "#loginDialog[open]");
  // Keep this page alive to exercise the interval before the scheduled reload.
  await page.evaluate(() => {
    window.findYP<YpLogin>("yp-login")[0].reloadPageOnDialogClose = false;
  });
  await click(page, ".closeLoginDialog");
  state.userId = 7;
  await page.evaluate(() => window.appUser.loginFromSaml());
  await signedIn(page);
  await waitFor(page, ".up-vote-icon");
  await settle(page);
  assert.equal(state.requests.filter(row => row.url.endsWith("/endorse")).length, 0);
});

for (const timing of ["before", "after"]) {
  test(`external login resumes a vote when the replacement card mounts ${timing} verification`, async t => {
    const { page, state, go } = await fixture(t);
    await go("/group/1", ".up-vote-icon");
    await page.waitForFunction(() => window.appUser.hasCompletedInitialLoginCheck);
    await click(page, ".up-vote-icon");
    await waitFor(page, "#loginDialog[open]");
    const original = await page.evaluateHandle(() => window.findYP<YpPostActions>("yp-post-actions")
      .find(actions => actions.post.id === 41 && !!actions.$$(".up-vote-icon"))!);
    const session = Promise.withResolvers<void>();
    const group = Promise.withResolvers<void>();
    state.holdResponses.set("/api/users/loggedInUser/isloggedin", session.promise);
    if (timing === "after") state.holdResponses.set("/api/groups/1", group.promise);
    state.userId = 7;
    const login = page.evaluate(() => window.appUser.loginFromSaml());
    try {
      // Admin rights reload the list independently of the session request.
      await page.waitForFunction(card => !card.isConnected, {}, original);
      if (timing === "before") await waitFor(page, ".up-vote-icon");
      session.resolve();
      await login;
      await signedIn(page);
      if (timing === "after") {
        await settle(page);
        assert.equal(state.requests.filter(row => row.url.endsWith("/endorse")).length, 0);
      }
    } finally {
      group.resolve();
      session.resolve();
      await login;
    }
    await page.waitForFunction(() => window.findYP<YpPostActions>("yp-post-actions")
      .some(card => card.post.id === 41 && card.isEndorsed), { timeout: 5000 });
    assert.deepEqual(state.requests.filter(row => row.url.endsWith("/endorse"))
      .map(row => [row.method, row.url, JSON.parse(row.body).value]), [["POST", "/api/pending/posts/41/endorse", 1]]);
  });
}
test("a slow email prompt survives the ratings and registration requests after external login", async t => {
  const { page, state, go } = await fixture(t);
  Object.assign(state.group.configuration, {
    customRatings: [{ name: "Benefit", numberOf: 5, emoji: "⭐" }],
    registrationQuestionsJson: [{ type: "textField", uniqueId: "town", text: "Town" }],
  });
  const email = Promise.withResolvers<void>();
  state.holdResponses.set(featurePath("yp-missing-email"), email.promise);
  try {
    await go("/group/1", "yp-post-ratings-info");
    await click(page, "button", "yp-post-ratings-info");
    await waitFor(page, "#loginDialog[open]");
    state.userId = 7;
    state.loginDetails = { missingEmail: true, loginProvider: "saml" };
    await page.evaluate(() => window.appUser.loginFromSaml());
    await waitFor(page, "#ratingsDialog[open]");
    await page.waitForFunction(() =>
      window.findYP("yp-registration-questions-dialog")[0]?.shadowRoot?.querySelector("md-dialog[open]"));
    await page.waitForFunction(() => window.appDialogs.loadingDialogOpen);
  } finally {
    email.resolve();
  }
  await page.waitForFunction(() =>
    window.findYP("yp-missing-email")[0]?.shadowRoot?.querySelector("md-dialog[open]"));
  assert.deepEqual(await page.evaluate(() => {
    const email = window.findYP("yp-missing-email")[0] as HTMLElement & { onlyConfirmingEmail: boolean };
    return [email.onlyConfirmingEmail, window.findYP("#ratingsDialog[open]").length,
      window.findYP("yp-registration-questions-dialog").length, window.appDialogs.loadingDialogOpen];
  }), [false, 1, 1, false]);
  await click(page, '[slot="actions"] md-text-button:nth-child(3)', "yp-missing-email");
  await click(page, '[slot="actions"] md-text-button:last-child', "yp-registration-questions-dialog");
  await page.waitForFunction(() => window.appUser.user?.hasRegistrationAnswers);
  const score = ".choices button:nth-child(4)";
  await click(page, score, "yp-dialog-ratings");
  await waitFor(page, score + '[aria-pressed="true"]');
  await click(page, ".closeButton", "yp-dialog-ratings");
  await waitFor(page, ".summary yp-rating");
  assert.equal(state.requests.filter(row => row.url === "/api/ratings/41/0").length, 1);
});

test("login and ratings dialogs load when requested and release the loading status", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.group.configuration.customRatings = [{ name: "Benefit", numberOf: 5, emoji: "⭐" }];
  await site.go("/group/1", "yp-post-ratings-info");
  await click(page, "button", "yp-post-ratings-info");
  await waitFor(page, "yp-login");
  await waitFor(page, "#loginDialog[open]");
  await checkScreen(page, "login");
  assert.equal(await page.evaluate(() => window.appDialogs.loadingDialogOpen), false);
  state.userId = 7;
  await site.go("/group/1", "yp-post-ratings-info");
  await signedIn(page);
  await click(page, "button", "yp-post-ratings-info");
  await waitFor(page, "#ratingsDialog[open]");
  await checkScreen(page, "ratings");
  assert.ok(await page.evaluate(() => {
    const dialog = window.findYP("#ratingsDialog")[0];
    const headline = dialog.querySelector('[slot="headline"]')!.getBoundingClientRect();
    const idea = dialog.querySelector(".idea")!.getBoundingClientRect();
    const close = dialog.querySelector(".closeButton")!.getBoundingClientRect();
    return headline.bottom <= idea.top && close.width < headline.width / 2;
  }), "Ratings keep the title above the idea and a separate close button");
  state.rejectRatings = true;
  const score = '.choices button:nth-child(4)';
  await click(page, score);
  await waitFor(page, '.error[role="status"]');
  assert.equal(await page.evaluate(() => window.appUser.ratingPostsIndex[41]), undefined);
  state.rejectRatings = false;
  await click(page, score);
  await waitFor(page, score + '[aria-pressed="true"]');
  assert.equal(await page.evaluate(() => window.appUser.ratingPostsIndex[41][0].value), 4);
  state.redirectRatingDelete = true;
  await click(page, score);
  await page.waitForFunction(css => window.findYP('.error[role="status"]').length ||
    window.findYP(css + '[aria-pressed="false"]').length, {}, score);
  assert.equal(await page.evaluate(() => window.appUser.ratingPostsIndex[41]?.[0]?.value), 4);
  assert.equal(await page.evaluate(css => window.findYP(css)[0].getAttribute("aria-pressed"), score), "true");
  state.redirectRatingDelete = false;
  await click(page, score);
  await waitFor(page, score + '[aria-pressed="false"]');
  await click(page, ".closeButton", "yp-dialog-ratings");
  assert.equal(await page.evaluate(() => window.appDialogs.loadingDialogOpen), false);
  assert.deepEqual(state.requests.filter(r => r.url === "/api/ratings/41/0").map(r => r.method),
    ["POST", "POST", "DELETE", "DELETE"]);
});

test("a confirmed rating reaches the replacement row when the grid becomes a list", async t => {
  const { page, state, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  state.group.configuration.itemViewMode = "grid";
  state.group.configuration.customRatings = [{ name: "Benefit", numberOf: 5, emoji: "⭐" }];
  await go("/group/1", "yp-post-ratings-info");
  await signedIn(page);
  await waitFor(page, "yp-post-card#postCard41");
  await click(page, "button", "yp-post-ratings-info");
  await waitFor(page, "#ratingsDialog[open]");
  const score = ".choices button:nth-child(4)";
  await click(page, score);
  await waitFor(page, score + '[aria-pressed="true"]');
  await page.setViewport({ width: 390, height: 844 });
  await waitFor(page, "yp-post-list-item#postCard41");
  await waitFor(page, "#ratingsDialog[open]");
  const path = "/api/posts/41";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  try {
    const reading = page.waitForRequest(req => new URL(req.url()).pathname === path, { timeout: 5000 });
    await click(page, ".closeButton", "yp-dialog-ratings");
    await reading;
    // A point confirmation has advanced the count since the ratings snapshot.
    await page.evaluate(() => {
      window.findYP<YpPostsList>("yp-posts-list")[0].posts!.find(post => post.id === 41)!.counter_points++;
    });
  } finally {
    hold.resolve();
  }
  await waitFor(page, ".summary yp-rating");
  const copies = await page.evaluate(() => {
    const cache = window.appGlobals.cache;
    const control = window.findYP<HTMLElement & { post: YpPostData }>("yp-post-ratings-info")
      .find(view => view.post.id === 41 && view.checkVisibility())!;
    return [control.post, cache.getPostFromCache(41), cache.currentPostListForGroup[1].find(post => post.id === 41)!]
      .map(post => ({ points: post.counter_points, ...post.public_data?.ratings?.[0] }));
  });
  for (const copy of copies) assert.deepEqual(copy, { points: 5, averageRating: 4, count: 1 });
});

test("rating an idea keeps both debate drafts through adding and removing the score", async t => {
  const { state, page, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  state.group.configuration.customRatings = [{ name: "Benefit", numberOf: 5, emoji: "⭐" }];
  state.group.configuration.allowPointAudioUploads = true;
  state.posts[0].counter_points = 0;
  await go("/group/1", "yp-post-ratings-info");
  await signedIn(page);
  await click(page, "#mainArea");
  await waitFor(page, "#up_point");
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 0);
  await page.evaluate(() => window.findYP("#up_point")[0].shadowRoot!.querySelector("textarea")!.focus());
  await page.keyboard.type("Keep the crossing");
  await page.evaluate(() => {
    window.findYP("#audioFileUploadDown")[0].dispatchEvent(new CustomEvent("success", { detail: { audioId: 9 } }));
  });
  const drafts = () => page.evaluate(() => [
    window.findYP("#up_point")[0]?.shadowRoot?.querySelector("textarea")?.value,
    window.findYP<YpPostPoints>("yp-post-points")[0]?.uploadedAudioDownId,
  ]);
  const expected = ["Keep the crossing", 9];
  assert.deepEqual(await drafts(), expected);
  const pointLoads = () => state.requests.filter(item => item.url.startsWith("/api/posts/41/points")).length;
  const initialLoads = pointLoads();
  for (const adding of [true, false]) {
    await click(page, "button", "yp-post-ratings-info");
    await waitFor(page, "#ratingsDialog[open]");
    const score = ".choices button:nth-child(4)";
    await click(page, score);
    await waitFor(page, score + `[aria-pressed="${adding}"]`);
    await click(page, ".closeButton", "yp-dialog-ratings");
    await page.waitForFunction(show =>
      !window.findYP("#ratingsDialog")[0]?.shadowRoot?.querySelector("dialog[open]") &&
      !!window.findYP("yp-post-ratings-info").length &&
      Boolean(window.findYP(".summary yp-rating").length) === show, {}, adding);
    assert.deepEqual(await drafts(), expected);
    assert.equal(pointLoads(), initialLoads);
  }
  await click(page, ".submitButton[is-up]", "yp-post-points");
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 1);
  assert.deepEqual(await drafts(), ["", 9]);
  assert.deepEqual(await page.evaluate(() => {
    const cache = window.appGlobals.cache;
    return [cache.getPostFromCache(41).counter_points, cache.currentPostListForGroup[1][0].counter_points];
  }), [1, 1]);
});

for (const returnEarly of [false, true]) {
  const timing = returnEarly ? "before" : "after";
  test(`a survey vote survives Results when returning to Voting ${timing} confirmation`, async t => {
    const { page, state, go } = await fixture(t, 1280, 920);
    state.userId = 7;
    Object.assign(state.group.configuration, {
      groupType: 1, allOurIdeas: { earl: { active: true, configuration: { hide_analysis: true } } },
    });
    await go("/group/1", "aoi-survey-intro");
    await signedIn(page);
    await click(page, "#votingTab");
    await waitFor(page, "#leftAnswerButton");
    const path = "/api/allOurIdeas/1/questions/17/prompts/101/votes";
    const release = Promise.withResolvers<void>();
    state.holdResponses.set(path, release.promise);
    const vote = page.waitForRequest(request => new URL(request.url()).pathname === path, { timeout: 5000 });
    try {
      await click(page, "#leftAnswerButton");
      await vote;
      await click(page, "#resultsTab");
      await waitFor(page, "aoi-survey-results");
      assert.equal(await page.evaluate(() => window.findYP("aoi-survey-voting").length), 0);
      if (returnEarly) {
        await click(page, "#votingTab");
        await waitFor(page, "#leftAnswerButton");
        assert.equal(await page.evaluate(() => window.findYP("#leftAnswerButton, #rightAnswerButton")
          .every(button => button.hasAttribute("disabled"))), true);
      }
    } finally {
      release.resolve();
    }
    await page.waitForFunction(() => window.findYP<AoiSurvey>("aoi-survey")[0].currentPromptId === 102,
      { timeout: 5000 });
    if (!returnEarly) await click(page, "#votingTab");
    await waitFor(page, "#leftAnswerButton:not([disabled])");
    assert.deepEqual(await page.evaluate(() => {
      const survey = window.findYP<AoiSurvey>("aoi-survey")[0];
      const voting = window.findYP<AoiSurveyVoting>("aoi-survey-voting")[0];
      return [survey.totalNumberOfVotes, survey.question.votes_count, survey.question.visitor_votes,
        voting.promptId, voting.appearanceLookup, voting.leftAnswer?.content, voting.rightAnswer?.content];
    }), [1, 13, 3, 102, 1102, "Better lighting", "Build a cycle lane"]);
    await click(page, "#rightAnswerButton");
    await page.waitForFunction(() => window.findYP<AoiSurvey>("aoi-survey")[0].currentPromptId === 103);
    assert.deepEqual(state.requests.filter(row => row.url.includes("/prompts/")).map(row => {
      const { prompt_id, appearance_lookup, direction } = JSON.parse(row.body);
      return [prompt_id, appearance_lookup, direction];
    }), [[101, "pair-101", "left"], [102, 1102, "right"]]);
  });
}

for (const fromList of [true, false]) {
  const route = fromList ? "opening the idea" : "returning to the group";
  test(`a pending rating refresh survives ${route} and keeps the debate draft`, async t => {
    const { page, state, go } = await fixture(t, 1280, 920);
    state.userId = 7;
    state.group.configuration.customRatings = [{ name: "Benefit", numberOf: 5, emoji: "⭐" }];
    await go("/group/1", "yp-post-ratings-info");
    await signedIn(page);
    const openIdea = async () => {
      await click(page, "#mainArea");
      await waitFor(page, "#up_point");
    };
    const back = async () => {
      await page.goBack();
      await waitFor(page, "yp-posts-list");
    };
    const typeDraft = () => page.evaluate(() => {
      window.findYP<HTMLInputElement>("#up_point")[0].value = "Keep writing";
    });
    if (!fromList) {
      await openIdea();
      await typeDraft();
    }
    await click(page, "button", "yp-post-ratings-info");
    await waitFor(page, "#ratingsDialog[open]");
    const score = ".choices button:nth-child(4)";
    await click(page, score);
    await waitFor(page, score + '[aria-pressed="true"]');
    const path = "/api/posts/41";
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const result = page.waitForResponse(res => new URL(res.url()).pathname === path);
    try {
      const reading = page.waitForRequest(req => new URL(req.url()).pathname === path);
      await click(page, ".closeButton", "yp-dialog-ratings");
      await reading;
      if (fromList) {
        await openIdea();
        await typeDraft();
      } else {
        await back();
      }
    } finally {
      hold.resolve();
    }
    await (await result).json();
    const checkRating = async () => {
      await waitFor(page, ".summary yp-rating");
      const aggregate = await page.evaluate(() =>
        window.findYP<HTMLElement & { post: YpPostData }>("yp-post-ratings-info")
          .find(view => view.post.id === 41 && view.checkVisibility())?.post.public_data?.ratings?.[0]);
      assert.deepEqual(aggregate, { averageRating: 4, count: 1 });
    };
    await checkRating();
    if (!fromList) {
      await openIdea();
      await checkRating();
    }
    assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#up_point")[0].value), "Keep writing");
    if (fromList) {
      await back();
      await checkRating();
    }
  });
}

for (const timing of ["before", "after"]) {
  test(`a rating saved on an idea survives navigation ${timing} its totals arrive`, async t => {
    const { state, page, go } = await fixture(t);
    state.userId = 7;
    state.group.configuration.customRatings = [{ name: "Benefit", numberOf: 5, emoji: "⭐" }];
    await go("/group/1", "yp-post-ratings-info");
    await signedIn(page);
    await click(page, "#mainArea");
    await waitFor(page, "yp-post-header");
    await click(page, "button", "yp-post-ratings-info");
    await waitFor(page, "#ratingsDialog[open]");
    const score = ".choices button:nth-child(4)";
    await click(page, score);
    await waitFor(page, score + '[aria-pressed="true"]');
    const summary = () => page.evaluate(() => window.findYP<HTMLElement & { post: YpPostData }>("yp-post-ratings-info")
      .find(view => view.post.id === 41 && view.checkVisibility())?.post.public_data?.ratings?.[0]);
    const path = "/api/posts/41";
    const release = Promise.withResolvers<void>();
    if (timing === "before") state.holdResponses.set(path, release.promise);
    try {
      const reading = page.waitForRequest(req => new URL(req.url()).pathname === path);
      await click(page, ".closeButton", "yp-dialog-ratings");
      await reading;
      if (timing === "after") {
        await waitFor(page, ".summary yp-rating");
        assert.deepEqual(await summary(), { count: 1, averageRating: 4 });
      }
      await click(page, ".rightArrowNavigationButton");
      await page.waitForFunction(() => location.pathname.startsWith("/post/42") &&
        window.findYP<HTMLElement & { post: YpPostData }>("yp-post-ratings-info").some(view => view.post.id === 42));
    } finally {
      release.resolve();
    }
    await page.waitForFunction(() => window.appGlobals.cache.getPostFromCache(41)
      ?.public_data?.ratings?.[0]?.averageRating === 4, { timeout: 5000 });
    assert.equal(await page.evaluate(() => window.findYP<HTMLElement & { post: YpPostData }>("yp-post-ratings-info")
      .find(view => view.post.id === 42 && view.checkVisibility())!.post.public_data?.ratings?.[0]), undefined);
    await click(page, ".leftArrowNavigationButton");
    await page.waitForFunction(() => location.pathname.startsWith("/post/41") &&
      window.findYP<HTMLElement & { post: YpPostData }>("yp-post-ratings-info").some(view => view.post.id === 41));
    const expected = { count: 1, averageRating: 4 };
    assert.deepEqual(await summary(), expected);
    assert.deepEqual(await page.evaluate(() => {
      const cache = window.appGlobals.cache;
      // Copy the shared aggregate so both entries survive browser serialization.
      return [cache.getPostFromCache(41), cache.currentPostListForGroup[1][0]]
        .map(post => ({ ...post.public_data?.ratings?.[0] }));
    }), [expected, expected]);
    for (let i = 0; i < 3 && new URL(page.url()).pathname.startsWith("/post/"); i++) await page.goBack();
    await waitFor(page, "yp-posts-list");
    await waitFor(page, ".summary yp-rating");
    assert.deepEqual(await summary(), expected);
  });
}

test("sharing uses the selected idea and reports only completed actions", async t => {
  const { page, go, origin } = await fixture(t);
  await page.evaluateOnNewDocument(() => {
    Object.defineProperties(navigator, {
      share: { configurable: true, value: undefined },
      clipboard: { configurable: true, value: {
        writeText: async (value: string) => sessionStorage.setItem("test-copy", value),
      } },
    });
    window.open = () => { throw new Error("Unexpected external navigation"); };
  });
  await go("/group/1", ".up-vote-icon");
  await page.evaluate(() => {
    const activity = window.appGlobals.activity.bind(window.appGlobals);
    window.appGlobals.activity = (type, action, id, target) => {
      if (type !== "postShared") return activity(type, action, id, target);
      sessionStorage.setItem("test-share", JSON.stringify([action, id]));
    };
  });
  const openShare = async (index: number) => {
    await page.evaluate(i => {
      const button = window.findYP(".share md-filled-tonal-icon-button")[i];
      button.focus();
      button.click();
    }, index);
    await page.waitForFunction(() => window.findYP("yp-share-menu[opened]").length === 1);
    await settle(page);
    return page.evaluate(() => window.findYP("yp-share-menu[opened]")[0].getAttribute("url"));
  };
  assert.equal(await openShare(0), origin + "/post/41");
  await checkScreen(page, "share");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !window.findYP("yp-share-menu")[0].checkVisibility());
  assert.equal(await page.evaluate(() => sessionStorage.getItem("test-share")), null);
  assert.equal(await page.evaluate(() => window.findYP(".share md-filled-tonal-icon-button")[0]
    .matches(":focus-within")), true);
  assert.equal(await openShare(1), origin + "/post/42");
  await click(page, "#clipboard", "yp-share-menu");
  await page.waitForFunction(() => !!sessionStorage.getItem("test-share"));
  assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("test-share")!)), ["clipboard", 42]);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("test-copy")),
    "Plant trees on Main Street\n\n" + origin + "/post/42");
  await page.waitForFunction(() => !window.findYP("yp-share-menu")[0].checkVisibility());
  await page.evaluate(() => {
    sessionStorage.removeItem("test-share");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async () => { throw new DOMException("Denied by test", "NotAllowedError"); },
    } });
    document.addEventListener("yp-open-toast", event => {
      const message = (event as CustomEvent).detail?.text;
      if (message === window.appGlobals.i18nTranslation.t("clipboardFailed")) {
        sessionStorage.setItem("test-denied", "true");
      }
    });
  });
  assert.equal(await openShare(0), origin + "/post/41");
  await click(page, "#clipboard", "yp-share-menu");
  await page.waitForFunction(() => !!sessionStorage.getItem("test-denied") &&
    !window.findYP("yp-share-menu")[0].checkVisibility());
  assert.equal(await page.evaluate(() => sessionStorage.getItem("test-share")), null);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", { value: async ({ url }: ShareData) => {
      sessionStorage.setItem("test-native", url!);
    } });
    window.findYP(".share md-filled-tonal-icon-button")[0].click();
  });
  await page.waitForFunction(() => sessionStorage.getItem("test-native") !== null);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("test-native")), origin + "/post/41");
  assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("test-share")!)), ["native", 41]);
  assert.equal(new URL(page.url()).pathname, "/group/1");
});

test("share and translation dialogs register their actions on the first open", async t => {
  const { page, go } = await fixture(t);
  await go("/group/1", ".up-vote-icon");
  const names = await page.evaluate(async () => {
    await window.appDialogs.getDialogAsync("shareDialog", () => {});
    return window.findYP("yp-share-menu")[0].querySelectorAll(":scope > *").length;
  });
  assert.equal(names, 5);
  assert.equal(await page.evaluate(() => window.findYP("yp-share-menu > :not(:defined)").length), 0);
  assert.equal(await page.evaluate(() => window.findYP("share-target-x").length), 1);
  await page.evaluate(async () => {
    await window.appDialogs.getDialogAsync<HTMLElement>("autoTranslateDialog", dialog => {
      const choices = dialog.shadowRoot!.querySelector<HTMLElement & { open: boolean }>("md-dialog")!;
      choices.open = true;
    });
  });
  const labels = await page.evaluate(() => Array.from(window.findYP("yp-autotranslate-dialog")[0].shadowRoot!
    .querySelectorAll("md-text-button"), button => button.textContent.trim()));
  assert.deepEqual(labels.map(label => label.toLowerCase()), ["never", "no", "yes", "always"]);
  await checkScreen(page, "translate");
  await click(page, ".buttons md-text-button:nth-child(2)", "yp-autotranslate-dialog");
  await page.waitForFunction(() => !window.findYP("yp-autotranslate-dialog")[0].shadowRoot!
    .querySelector("md-dialog[open]"));
  assert.equal(await page.evaluate(() => sessionStorage.getItem("dontPromptForAutoTranslation")), "true");
});

test("cookie choices have visible labels, fit a narrow screen and wait for input", async t => {
  const site = await fixture(t, 320, 760);
  const { page } = site;
  await site.go("/group/1", ".up-vote-icon");
  await page.evaluate(() => window.appDialogs.openPixelCookieConfirm("fixture"));
  await waitFor(page, "#pixelTrackingCookieConfirm[open]");
  await delay(220);
  await checkScreen(page, "consent");
  const buttons = await page.evaluate(() =>
    window.findYP("#pixelTrackingCookieConfirm md-text-button")
      .map(button => ({ text: button.textContent.trim(), bounds: button.getBoundingClientRect().toJSON() })));
  assert.equal(buttons.length, 2);
  for (const { text, bounds } of buttons) assert.ok(text.length && bounds.left >= 0 && bounds.right <= 320);
  assert.equal(await page.evaluate(() => localStorage.getItem("consentGivenForFacebookPixelTracking")), null);
  await click(page, "#pixelTrackingCookieConfirm [slot=dismiss]");
  assert.equal(await page.evaluate(() => localStorage.getItem("disableFacebookPixelTracking")), "true");
  assert.equal(await page.evaluate(() => window.findYP("#pixelTrackingCookieConfirm[open]").length), 0);
});

test("an older, slower search cannot replace the latest matching idea", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.searchDelays.set("trees", 450);
  await site.go("/group/1", ".up-vote-icon");
  async function search(term: string) {
    await page.evaluate(value => {
      const input = window.findYP<HTMLInputElement>("#searchInput")[0];
      input.value = value;
      input.dispatchEvent(new Event("input"));
      input.focus();
    }, term);
    const request = page.waitForRequest(req => req.url().includes("/search/" + encodeURIComponent(term)));
    await page.keyboard.press("Enter");
    await request;
  }
  await search("trees");
  await search("lighting");
  await waitFor(page, "#postCard43");
  await delay(500);
  const view = () => page.evaluate(() => {
    const list = window.findYP<YpPostsList>("yp-posts-list")[0];
    return [list.postsCount, list.posts?.map(post => post.id)];
  });
  assert.deepEqual(await view(), [1, [43]]);
  await search("a/b?#");
  await page.waitForFunction(() => window.findYP<YpPostsList>("yp-posts-list")[0].noPosts);
  assert.deepEqual(await view(), [0, []]);
  await page.keyboard.press("Escape");
  await waitFor(page, "#postCard41");
  assert.deepEqual(await view(), [3, [41, 42, 43]]);
});

test("rejected votes can be retried, with hidden totals revealed only on confirmation", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  state.group.configuration.hideVoteCountUntilVoteCompleted = true;
  state.rejectVotes = true;
  await site.go("/group/1", ".up-vote-icon");
  await signedIn(page);
  await click(page, ".up-vote-icon");
  await page.waitForFunction(() => window.findYP(".voteStatus")[0].textContent?.includes("not confirmed"));
  const vote = () => page.evaluate(() => {
    const action = window.findYP<YpPostActions>("yp-post-actions")[0];
    return [action.post.counter_endorsements_up, action.endorseValue, action.hideVoteCount, action.votingStateDisabled];
  });
  assert.deepEqual(await vote(), [24, 0, true, false]);
  await capture(page, "vote-error");
  state.rejectVotes = false;
  await click(page, ".up-vote-icon");
  await page.waitForFunction(() => window.appUser.endorsementPostsIndex[41]?.value === 1);
  assert.deepEqual(await vote(), [25, 1, false, false]);
  assert.equal(state.requests.filter(r => r.url.endsWith("/endorse")).length, 2);
});

async function ideaDrafts(t: TestContext, moderated = false, limit = "1") {
  const site = await fixture(t, 1280, 920);
  const { state, page, go } = site;
  state.userId = 7;
  Object.assign(state.group.configuration, {
    hideNewPointOnNewIdea: true, maxNumberOfGroupVotes: limit, allPostsBlockedByDefault: moderated,
  });
  await go("/group/1/new_post", "#description");
  await signedIn(page);
  const draft = await page.evaluate(() => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    for (const [selector, value] of [["#name", "New crossing"], ["#description", "Keep this draft"]]) {
      const field = editor.$$(selector) as HTMLInputElement;
      field.value = value;
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
    const queue = window.appGlobals.offline;
    queue.save({ kind: "post", method: "POST", targetId: 1, summary: "Earlier idea", body: "name=Earlier+idea" }, 7);
    return queue.pending()[0];
  });
  const writes = () => state.requests.filter(row => row.method === "POST" &&
    ["/api/posts/1", "/api/pending/posts/1"].includes(row.url)).map(row => row.url);
  return { ...site, draft, writes };
}

for (const action of ["idea", "endorse", "remove"]) {
  test(`online ${action} stays bound to the original account when the cookie changes after verification`, async t => {
    const { page, state, go } = await fixture(t, 1280, 920);
    state.userId = 7;
    Object.assign(state.group.configuration, { maxNumberOfGroupVotes: "1", hideNewPointOnNewIdea: true });
    if (action === "remove") {
      state.votes.set(41, { id: 7, post_id: 41, value: 1, user_id: 7, Post: { group_id: 1 } });
    }
    const idea = action === "idea";
    await go(idea ? "/group/1/new_post" : "/group/1", idea ? "#description" : ".up-vote-icon");
    await signedIn(page);
    const before = [...state.votes];
    const path = "/api/groups/1/configuration";
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const checked = page.waitForResponse(res => res.url().endsWith("/isloggedin"));
    const waiting = page.waitForRequest(req => new URL(req.url()).pathname === path);
    const sending = page.evaluate(async idea => {
      if (idea) {
        const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
        for (const [selector, value] of [["#name", "Safer roads"], ["#description", "Only for this account"]]) {
          const field = editor.$$(selector) as HTMLInputElement;
          field.value = value;
          field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        }
        await editor.customSubmit();
      } else {
        await window.findYP<YpPostActions>("yp-post-actions").find(el => !el.onlyShowDebate && el.post.id === 41)!
          .generateEndorsement(1);
      }
    }, idea);
    const write = page.waitForResponse(res => ["POST", "DELETE"].includes(res.request().method()) &&
      (res.url().endsWith("/posts/1") || res.url().endsWith("/endorse")));
    try {
      await waiting;
      assert.equal((await (await checked).json()).id, 7);
      state.userId = 8;
    } finally {
      hold.resolve();
    }
    const response = await write;
    await sending;
    assert.equal(response.status(), 412);
    assert.deepEqual([...state.votes], before);
    assert.equal(state.posts.length, 3);
    assert.equal(await page.evaluate(() => window.appUser.user?.id), 7);
    if (idea) {
      assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#description")[0].value), "Only for this account");
      await waitFor(page, ".validationMessage");
    } else {
      assert.equal(await page.evaluate(() => window.appUser.endorsementPostsIndex[41]?.value), action === "remove" ? 1 : undefined);
    }
  });
}

test("an unlimited editor rechecks a newly imposed allowance after a pending idea spends it", async t => {
  const { page, state, draft, writes } = await ideaDrafts(t, false, "0");
  state.group.configuration.maxNumberOfGroupVotes = "1";
  assert.equal(await page.evaluate(item => window.appGlobals.offline.send(item), draft), "sent");
  await page.evaluate(() => window.findYP<YpPostEdit>("yp-post-edit")[0].customSubmit());
  assert.deepEqual(writes(), ["/api/pending/posts/1"]);
  await waitFor(page, ".validationMessage");
  assert.match(await page.evaluate(() => window.findYP(".validationMessage")[0].textContent), /uses one vote/);
  assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#description")[0].value), "Keep this draft");
  assert.equal(state.votes.size, 1);

  // Removing the limit should let the same editor retry, without a reload.
  state.group.configuration.maxNumberOfGroupVotes = null;
  await page.evaluate(() => window.findYP<YpPostEdit>("yp-post-edit")[0].customSubmit());
  assert.equal(writes().length, 2);
  assert.equal(state.votes.size, 2);
});

test("the online idea editor respects the last vote after closing a pending send", async t => {
  const { page, state, writes } = await ideaDrafts(t);
  const path = "/api/pending/posts/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const buttons = () => page.evaluate(() => Array.from(window.findYP<YpPostEdit>("yp-post-edit")[0]
    .shadowRoot!.querySelectorAll<HTMLButtonElement>(".primarySaveButton md-filled-button, .actionBar md-filled-button"),
    button => button.disabled));
  try {
    await click(page, "button.review");
    const sending = page.waitForRequest(req => new URL(req.url()).pathname === path);
    await click(page, "li button", "yp-pending-submissions");
    await sending;
    await click(page, "dialog > button.secondary", "yp-pending-submissions");
    assert.deepEqual(await buttons(), [true, true]);
    await page.evaluate(async () => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      (editor.$$("form") as HTMLFormElement).requestSubmit();
      await editor.submit(false);
    });
    assert.deepEqual(writes(), []);
  } finally {
    hold.resolve();
  }
  await page.waitForFunction(() => window.appUser.groupCurrentVoteCountIndex[1] === 1);
  await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
  await waitFor(page, ".validationMessage");
  assert.match(await page.evaluate(() => window.findYP(".validationMessage")[0].textContent), /uses one vote/);
  assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#description")[0].value), "Keep this draft");
  assert.deepEqual(writes(), [path]);
  assert.equal(state.votes.size, 1);
});

test("an online idea reserves the last vote until the author's endorsement is confirmed", async t => {
  const { page, state, draft, writes } = await ideaDrafts(t);
  const path = "/api/pending/posts/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const sendPending = () => page.evaluate(item => window.appGlobals.offline.send(item), draft);
  try {
    const sending = page.waitForRequest(req => new URL(req.url()).pathname === path);
    await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
    await sending;
    assert.equal(await sendPending(), "changed");
  } finally {
    hold.resolve();
  }
  await page.waitForFunction(() => location.pathname === "/post/44");
  assert.equal(await sendPending(), "limit");
  assert.deepEqual(await page.evaluate(() => window.appGlobals.offline.pending()), [draft]);
  assert.deepEqual(writes(), [path]);
  assert.equal(state.votes.size, 1);
});

for (const kind of ["video", "audio"] as const) {
  for (const leaving of [true, false]) {
    test(`a submitted idea attaches its original ${kind} once when the editor ${leaving ? "leaves" : "stays"}`, async t => {
      const { page, state, writes } = await ideaDrafts(t);
      const path = "/api/pending/posts/1";
      const attachmentPath = `/api/${kind}s/44/completeAndAddToPost`;
      const hold = Promise.withResolvers<void>();
      state.holdResponses.set(path, hold.promise);
      const issued = page.waitForRequest(req => new URL(req.url()).pathname === path);
      // A detached editor finishes submitting before the attachment request settles.
      const attached = page.waitForResponse(res => new URL(res.url()).pathname === attachmentPath);
      const submission = page.evaluate(async kind => {
        const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
        if (kind === "video") editor.uploadedVideoId = 91;
        else editor.uploadedAudioId = 91;
        const language = editor.language;
        await editor.customSubmit();
        return language;
      }, kind);
      try {
        await issued;
        await page.evaluate(({ kind, leaving }) => {
          const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
          if (kind === "video") editor.uploadedVideoId = 92;
          else editor.uploadedAudioId = 92;
          if (leaving) {
            history.pushState({}, "", "/group/1");
            window.dispatchEvent(new CustomEvent("location-changed"));
          }
        }, { kind, leaving });
        if (leaving) {
          await waitFor(page, ".up-vote-icon");
          assert.equal(await page.evaluate(() => window.findYP("yp-post-edit").length), 0);
        }
      } finally {
        hold.resolve();
      }
      const [appLanguage, response] = await Promise.all([submission, attached]);
      assert.equal(response.status(), 200);
      await settle(page);
      assert.deepEqual(writes(), [path]);
      const attachments = state.requests.filter(row => row.url.endsWith("/completeAndAddToPost"));
      assert.deepEqual(attachments.map(row => [row.method, row.url, JSON.parse(row.body)]),
        [["PUT", attachmentPath, { [kind + "Id"]: 91, appLanguage }]]);
      if (!leaving) await page.waitForFunction(() => location.pathname === "/post/44");
      assert.deepEqual(await page.evaluate(() => [
        location.pathname, window.appUser.groupCurrentVoteCountIndex[1],
        window.appUser.endorsementPostsIndex[44]?.value,
      ]), [leaving ? "/group/1" : "/post/44", 1, 1]);
    });
  }
}

test("leaving while the attachment is pending cancels the redirect without repeating either write", async t => {
  const { page, state, writes } = await ideaDrafts(t, false, "3");
  const path = "/api/audios/44/completeAndAddToPost";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const issued = page.waitForRequest(req => new URL(req.url()).pathname === path);
  const attached = page.waitForResponse(res => new URL(res.url()).pathname === path);
  const submission = page.evaluate(async () => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    editor.uploadedAudioId = 91;
    await editor.customSubmit();
  });
  try {
    await issued;
    await settle(page);
    assert.equal(await page.evaluate(() => location.pathname), "/group/1/new_post");
    assert.deepEqual(await page.evaluate(() => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      const button = editor.$$(".primarySaveButton md-filled-button") as HTMLButtonElement;
      const busy = [button.disabled, editor.submitDisabled, editor.$$("#spinner")!.hidden];
      button.click();
      return busy;
    }), [true, true, false]);
    await page.evaluate(() => {
      history.pushState({}, "", "/group/1");
      window.dispatchEvent(new CustomEvent("location-changed"));
    });
    await waitFor(page, ".up-vote-icon");
  } finally {
    hold.resolve();
  }
  await submission;
  assert.equal(await (await attached).text(), "OK");
  await settle(page);
  assert.equal(await page.evaluate(() => location.pathname), "/group/1");
  assert.deepEqual(writes(), ["/api/pending/posts/1"]);
  assert.equal(state.requests.filter(r => r.url === path).length, 1);
});

test("an unconfirmed recording warns the author without resubmitting an already saved idea", async t => {
  const { page, writes } = await ideaDrafts(t);
  const notices = await page.evaluate(async () => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    const original = window.fetch;
    const messages: string[] = [];
    const notice = (event: Event) => { messages.push((event as CustomEvent).detail.text); };
    document.addEventListener("yp-open-toast", notice);
    window.fetch = (url, init) => String(url).endsWith("/completeAndAddToPost")
      ? Promise.resolve(new Response("<html>Sign in</html>")) : original(url, init);
    try {
      editor.uploadedAudioId = 91;
      await editor.customSubmit();
      await new Promise(requestAnimationFrame);
      return messages;
    } finally {
      window.fetch = original;
      document.removeEventListener("yp-open-toast", notice);
    }
  });
  assert.ok(notices.some(text => text.includes("recording")));
  await page.waitForFunction(() => location.pathname === "/post/44");
  assert.deepEqual(writes(), ["/api/pending/posts/1"]);
});

test("leaving an online idea before confirmation keeps the last vote spent in the group", async t => {
  const { page, state, writes } = await ideaDrafts(t);
  const path = "/api/pending/posts/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const issued = page.waitForRequest(req => new URL(req.url()).pathname === path);
  const submission = page.evaluate(async () => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    await editor.customSubmit();
    return [editor.isConnected, editor.submitDisabled, editor.$$("#spinner")!.hidden];
  });
  try {
    await issued;
    await page.evaluate(() => {
      history.pushState({}, "", "/group/1");
      window.dispatchEvent(new CustomEvent("location-changed"));
    });
    await waitFor(page, ".up-vote-icon");
    assert.equal(await page.evaluate(() => window.findYP("yp-post-edit").length), 0);
    assert.equal(await page.evaluate(() => window.findYP<YpPostsList>("yp-posts-list")[0].posts!.some(post => post.id === 44)), false);
  } finally {
    hold.resolve();
  }
  assert.deepEqual(await submission, [false, false, true]);
  await page.waitForFunction(() => window.findYP<YpPostActions>("yp-post-actions").some(control => control.post.id === 44));
  await settle(page);
  assert.deepEqual(writes(), [path]);
  assert.deepEqual(await page.evaluate(() => [
    location.pathname, window.appUser.groupCurrentVoteCountIndex[1],
    window.appUser.endorsementPostsIndex[44]?.value,
    // Only the new idea can still be clicked, to undo its author vote.
    window.findYP<YpPostActions>("yp-post-actions").every(control =>
      control.post.id === 44 ? control.isEndorsed && !control.votingStateDisabled : control.votingStateDisabled),
  ]), ["/group/1", 1, 1, true]);
});

test("a late confirmation defers the group refresh while a replacement idea editor is open", async t => {
  const { page, state, writes } = await ideaDrafts(t, false, "3");
  const path = "/api/pending/posts/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const issued = page.waitForRequest(req => new URL(req.url()).pathname === path);
  const submission = page.evaluate(() => window.findYP<YpPostEdit>("yp-post-edit")[0].customSubmit());
  const navigate = (url: string) => page.evaluate(url => {
    history.pushState({}, "", url);
    window.dispatchEvent(new CustomEvent("location-changed"));
  }, url);
  try {
    await issued;
    await navigate("/group/1");
    await waitFor(page, ".up-vote-icon");
    await navigate("/group/1/new_post");
    await waitFor(page, "#description");
    await page.evaluate(() => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      (editor.$$("#name") as HTMLInputElement).value = "Another draft";
      (editor.$$("#description") as HTMLInputElement).value = "Keep this explanation";
    });
  } finally {
    hold.resolve();
  }
  await submission;
  await settle(page);
  assert.deepEqual(await page.evaluate(() => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    return [location.pathname, window.appGlobals.groupNeedsRefresh,
      (editor.$$("#name") as HTMLInputElement).value, (editor.$$("#description") as HTMLInputElement).value];
  }), ["/group/1/new_post", true, "Another draft", "Keep this explanation"]);
  await navigate("/group/1");
  await page.waitForFunction(() => window.findYP<YpPostsList>("yp-posts-list")[0]?.posts?.some(post => post.id === 44));
  assert.deepEqual(writes(), [path]);
});

test("a cached idea editor needs a fresh Save after navigating away during fingerprint collection", async t => {
  const { page, state, writes } = await ideaDrafts(t);
  const attempt = await page.evaluateHandle(() => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    const post = editor.post;
    const user = window.appUser, fingerprint = user.getBrowserFingerprintData;
    const hold = Promise.withResolvers<void>();
    let started = false;
    user.getBrowserFingerprintData = async prefix => {
      user.getBrowserFingerprintData = fingerprint;
      started = true;
      await hold.promise;
      return fingerprint.call(user, prefix);
    };
    const saving = editor.customSubmit();
    return { editor, post, get started() { return started; }, finish() { hold.resolve(); return saving; } };
  });
  try {
    await page.waitForFunction(value => value.started, {}, attempt);
    await page.evaluate(() => {
      history.pushState({}, "", "/domain/1");
      window.dispatchEvent(new CustomEvent("location-changed"));
    });
    await page.waitForFunction(({ editor }) => !editor.isConnected, {}, attempt);
    await page.evaluate(() => history.back());
    await page.waitForFunction(({ editor, post }) => editor.isConnected && editor.post !== post, {}, attempt);
    await settle(page);
    await attempt.evaluate(({ editor }) => {
      for (const [selector, value] of [["#name", "Replacement idea"], ["#description", "Keep this explanation"]]) {
        const field = editor.$$(selector) as HTMLInputElement;
        field.value = value;
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
    });
  } finally {
    await attempt.evaluate(value => value.finish());
    await attempt.dispose();
  }
  assert.deepEqual(writes(), []);
  await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
  await page.waitForFunction(() => location.pathname === "/post/44");
  const path = "/api/pending/posts/1";
  assert.deepEqual(writes(), [path]);
  const request = state.requests.find(row => row.method === "POST" && row.url === path)!;
  assert.equal(new URLSearchParams(request.body).get("name"), "Replacement idea");
});

test("a cached idea editor can save again after confirmation on another page", async t => {
  const { page, state, writes } = await ideaDrafts(t, false, "2");
  const path = "/api/pending/posts/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const issued = page.waitForRequest(req => new URL(req.url()).pathname === path);
  const original = await page.evaluateHandle(() => window.findYP<YpPostEdit>("yp-post-edit")[0]);
  const submission = original.evaluate(editor => editor.customSubmit());
  try {
    await issued;
    await page.evaluate(() => {
      history.pushState({}, "", "/domain/1");
      window.dispatchEvent(new CustomEvent("location-changed"));
    });
    await page.waitForFunction(() => !window.findYP("yp-post-edit").length);
  } finally {
    hold.resolve();
  }
  await submission;
  await page.evaluate(() => history.back());
  await waitFor(page, "#description");
  await settle(page);
  assert.deepEqual(await original.evaluate(editor => {
    const button = editor.$$(".primarySaveButton md-filled-button") as HTMLButtonElement;
    return [editor.isConnected, editor.submitDisabled, editor.$$("#spinner")!.hidden, button.disabled];
  }), [true, false, true, false]);
  await original.dispose();
  assert.deepEqual(writes(), [path]);
});

for (const moderated of [false, true]) {
  test(`online creation rechecks the allowance after a ${moderated ? "moderated" : "published"} pending idea in another tab`, async t => {
    const { page, state, draft, writes, newPage, origin } = await ideaDrafts(t, moderated);
    const other = await newPage();
    await other.goto(origin + "/domain/1", { waitUntil: "domcontentloaded" });
    await signedIn(other);
    await page.bringToFront();
    const path = "/api/pending/posts/1";
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const sending = other.waitForRequest(req => new URL(req.url()).pathname === path);
    const pending = other.evaluate(item => window.appGlobals.offline.send(item), draft);
    try {
      await sending;
      await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
      await page.waitForFunction(async () => (await navigator.locks.query()).pending?.some(
        lock => lock.name?.startsWith("yp-pending-")), { timeout: 4000 });
    } finally {
      hold.resolve();
    }
    assert.equal(await pending, "sent");
    await waitFor(page, ".validationMessage");
    assert.match(await page.evaluate(() => window.findYP(".validationMessage")[0].textContent), /uses one vote/);
    assert.equal(await page.evaluate(() => window.appUser.groupCurrentVoteCountIndex[1]), 1);
    assert.deepEqual(writes(), [path]);
    const id = [...state.votes.keys()][0];
    assert.equal(state.posts.some(post => post.id === id), !moderated);
    if (moderated) {
      assert.equal(await page.evaluate(postId => !!window.appGlobals.cache.postItemsCache[postId], id), false);
    }
  });
}

test("cancelling a replacement attachment removes the previous file from the submitted idea", async t => {
  const { state, page, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  Object.assign(state.group.configuration, { attachmentsEnabled: true, hideNewPointOnNewIdea: true });
  await go("/group/1/new_post", "#attachmentFileUpload");
  await signedIn(page);
  const select = (filename: string) => page.evaluate(name => {
    const upload = window.findYP<YpFileUpload>("#attachmentFileUpload")[0];
    const file = new File(["plan"], name, { type: "application/pdf" }) as YpUploadFileData;
    upload._fileChange({ target: { files: [file] } });
  }, filename);
  await select("first.pdf");
  await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0].uploadedDocumentFilename === "first.pdf");
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set("/upload/attachment", hold.promise);
  try {
    const writing = page.waitForRequest(request => new URL(request.url()).pathname === "/upload/attachment");
    await select("replacement.pdf");
    await writing;
    await page.evaluate(() => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      const upload = editor.$$("#attachmentFileUpload") as YpFileUpload;
      upload.cancel(upload.files.find(file => file.name === "replacement.pdf")!);
      for (const [selector, value] of [["#name", "Crossing"], ["#description", "Without a document"]]) {
        const field = editor.$$(selector) as HTMLInputElement;
        field.value = value;
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
    });
  } finally {
    hold.resolve();
  }
  assert.deepEqual(await page.evaluate(() => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    return [(editor.$$("#attachmentFileUpload") as YpFileUpload).files.length,
      (editor.$$("[name=uploadedDocumentUrl]") as HTMLInputElement).value,
      (editor.$$("[name=uploadedDocumentFilename]") as HTMLInputElement).value];
  }), [0, "", ""]);
  await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
  await page.waitForFunction(() => location.pathname === "/post/44");
  const writes = state.requests.filter(r => r.url === "/api/pending/posts/1" && r.method === "POST");
  assert.equal(writes.length, 1);
  const fields = new URLSearchParams(writes[0].body);
  assert.equal(fields.get("uploadedDocumentUrl"), "");
  assert.equal(fields.get("uploadedDocumentFilename"), "");
});

test("an idea waits for both its image and its document before saving", async t => {
  const { state, page, go, origin } = await fixture(t, 1280, 920);
  state.userId = 7;
  Object.assign(state.group.configuration, { attachmentsEnabled: true, hideNewPointOnNewIdea: true });
  await go("/group/1/new_post", "#attachmentFileUpload");
  await signedIn(page);
  const image = Promise.withResolvers<void>();
  const documentUpload = Promise.withResolvers<void>();
  state.holdResponses.set("/api/images", image.promise);
  state.holdResponses.set("/upload/attachment", documentUpload.promise);
  const creations = () => state.requests.filter(r => r.url === "/api/pending/posts/1" && r.method === "POST");
  const saveDisabled = () => page.evaluate(() => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    return [...editor.shadowRoot!.querySelectorAll<HTMLButtonElement>(
      ".primarySaveButton md-filled-button, .actionBar md-filled-button"
    )].map(button => button.disabled);
  });
  try {
    await page.evaluate(() => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      for (const [selector, value] of [["#name", "Crossing"], ["#description", "Attached plan"]]) {
        const field = editor.$$(selector) as HTMLInputElement;
        field.value = value;
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
      for (const [selector, filename, type] of [
        ["#imageFileUpload", "cover.png", "image/png"], ["#attachmentFileUpload", "plan.pdf", "application/pdf"],
      ]) {
        const uploader = editor.$$(selector) as YpFileUpload;
        const file = new File(["example"], filename, { type }) as YpUploadFileData;
        uploader._fileChange({ target: { files: [file] } });
      }
    });
    assert.deepEqual(await saveDisabled(), [true, true]);
    image.resolve();
    await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0]?.uploadedHeaderImageId === 12);
    assert.deepEqual(await saveDisabled(), [true, true]);
    await page.evaluate(async () => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      (editor.$$("form") as HTMLFormElement).requestSubmit();
      await editor.customSubmit();
      await editor.submit(false);
    });
    assert.equal(creations().length, 0);
    documentUpload.resolve();
    await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0]?.uploadedDocumentFilename === "plan.pdf");
    assert.deepEqual(await saveDisabled(), [false, false]);
    await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
    await page.waitForFunction(() => location.pathname === "/post/44");
    assert.equal(creations().length, 1);
    const fields = new URLSearchParams(creations()[0].body);
    assert.equal(fields.get("uploadedHeaderImageId"), "12");
    assert.equal(fields.get("uploadedDocumentFilename"), "plan.pdf");
    assert.equal(fields.get("uploadedDocumentUrl"), origin + "/upload/attachment");
  } finally {
    image.resolve();
    documentUpload.resolve();
  }
});

for (const scenario of ["late edit", "cleared required answer", "legacy edit"]) {
  test(`idea submission reads and validates answers after waiting for a group vote (${scenario})`, async t => {
    const { state, page, go } = await fixture(t);
    state.userId = 7;
    const legacy = scenario === "legacy edit";
    const clearing = scenario === "cleared required answer";
    Object.assign(state.group.configuration, {
      maxNumberOfGroupVotes: "1", hideNewPointOnNewIdea: true,
      ...(legacy ? { structuredQuestions: "Where?,80" } :
        { structuredQuestionsJson: [{ uniqueId: "where", type: "textField", text: "Where?", required: true }] }),
    });
    await go("/group/1/new_post", "#structuredQuestion_0");
    await signedIn(page);
    if (!legacy) await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0].liveQuestionIds.length === 1);
    const type = (selector: string, text: string) => page.evaluate((selector, text) => {
      const field = window.findYP<HTMLInputElement>(selector)[0];
      field.value = text;
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }, selector, text);
    await type("#name", "A safer crossing");
    await type("#structuredQuestion_0", "Old square");
    const hold = Promise.withResolvers<void>();
    const path = "/api/groups/1/configuration";
    state.holdResponses.set(path, hold.promise);
    const checking = page.waitForRequest(req => new URL(req.url()).pathname === path);
    const saving = page.evaluate(() => window.findYP<YpPostEdit>("yp-post-edit")[0].customSubmit());
    try {
      await checking;
      // Exercise both sides of the debounce. A cleared answer can already be
      // in the hidden field, while a last-second edit is only in the editor.
      await page.evaluate(ms => {
        Object.assign(window.findYP("yp-structured-question-edit")[0], { debounceTimeMs: ms });
      }, clearing ? 0 : 30000);
      await type("#structuredQuestion_0", clearing ? "" : "New crossing");
      if (clearing) await page.waitForFunction(() =>
        JSON.parse(window.findYP<YpPostEdit>("yp-post-edit")[0].structuredAnswersJson)[0]?.value === "");
    } finally {
      hold.resolve();
    }
    await saving;
    const writes = () => state.requests.filter(r => r.url === "/api/pending/posts/1" && r.method === "POST");
    if (clearing) {
      assert.equal(writes().length, 0);
      await waitFor(page, ".validationMessage");
      assert.match(await page.evaluate(() => window.findYP(".validationMessage")[0].textContent), /Where/);
      assert.equal(state.votes.size, 0);
      await type("#structuredQuestion_0", "New crossing");
      await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
    }
    await page.waitForFunction(() => location.pathname === "/post/44");
    assert.equal(writes().length, 1);
    const fields = new URLSearchParams(writes()[0].body);
    if (legacy) {
      assert.equal(fields.get("description"), "Where?\nNew crossing");
      assert.equal(fields.get("structuredAnswers"), "New crossing");
    } else {
      assert.deepEqual(JSON.parse(fields.get("structuredAnswersJson")!), [{ uniqueId: "where", value: "New crossing" }]);
    }
  });
}

for (const scenario of ["late edit", "cleared required answer", "legacy edit"]) {
  test(`offline ideas recheck the live answer after fingerprint generation (${scenario})`, async t => {
    const { state, page, go } = await fixture(t);
    const legacy = scenario === "legacy edit", clearing = scenario === "cleared required answer";
    state.userId = 7;
    Object.assign(state.group.configuration, {
      hideNewPointOnNewIdea: true,
      ...(legacy ? { structuredQuestions: "Where?,80" } :
        { structuredQuestionsJson: [{ uniqueId: "where", type: "textField", text: "Where?", required: true }] }),
    });
    await go("/group/1/new_post", "#structuredQuestion_0");
    await signedIn(page);
    if (!legacy) await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0].liveQuestionIds.length === 1);
    await page.evaluate(async () => { await document.fonts.load("600 16px Poppins"); });
    await page.setOfflineMode(true);
    try {
      await page.waitForFunction(() => !navigator.onLine);
      const pending = await page.evaluate(async clearing => {
        const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
        const type = (selector: string, value: string) => {
          const field = window.findYP<HTMLInputElement>(selector)[0];
          field.value = value;
          field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        };
        Object.assign(window.findYP("yp-structured-question-edit")[0], { debounceTimeMs: 30000 });
        type("#name", "Safer streets");
        type("#structuredQuestion_0", "Old square");
        const user = window.appUser, fingerprint = user.getBrowserFingerprintData;
        user.getBrowserFingerprintData = async prefix => {
          if (prefix === "point") type("#structuredQuestion_0", clearing ? "" : "New crossing");
          return fingerprint.call(user, prefix);
        };
        try {
          await editor.customSubmit();
          return window.appGlobals.offline.pending();
        } finally {
          user.getBrowserFingerprintData = fingerprint;
        }
      }, clearing);
      if (clearing) {
        assert.equal(pending.length, 0);
        await waitFor(page, ".validationMessage");
        assert.match(await page.evaluate(() => window.findYP(".validationMessage")[0].textContent), /Where/);
        assert.equal(new URL(page.url()).pathname, "/group/1/new_post");
      } else {
        assert.equal(pending.length, 1);
        const fields = new URLSearchParams(pending[0].body);
        if (legacy) {
          assert.equal(fields.get("description"), "Where?\nNew crossing");
          assert.equal(fields.get("structuredAnswers"), "New crossing");
        } else {
          assert.deepEqual(JSON.parse(fields.get("structuredAnswersJson")!), [{ uniqueId: "where", value: "New crossing" }]);
        }
      }
    } finally {
      await page.setOfflineMode(false);
    }
  });
}

test("consecutive moderated drafts start without the previous location, required answer or password", async t => {
  const { state, page, go } = await fixture(t);
  state.userId = 7;
  Object.assign(state.group.configuration, {
    allPostsBlockedByDefault: true, hideNewPointOnNewIdea: true,
    structuredQuestionsJson: [
      { uniqueId: "where", type: "textField", text: "Where?", required: true },
      { uniqueId: "access", type: "checkboxes", text: "Access",
        checkboxes: [{ text: "Enter code", isSpecify: true, subType: "password" }] },
    ],
  });
  await go("/group/1/new_post", ".specifyInput");
  await signedIn(page);
  await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0].liveQuestionIds.length === 2);
  const writes = () => state.requests.filter(r => r.url === "/api/pending/posts/1" && r.method === "POST")
    .map(request => new URLSearchParams(request.body));
  const coords = { latitude: 64.15, longitude: -21.94 };
  const cleared = await page.evaluate(async coords => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    editor.post = { ...editor.post!, location: coords };
    await editor.updateComplete;
    const field = (selector: string) => window.findYP<HTMLInputElement>(selector)[0];
    const fill = (selector: string, value: string) => {
      field(selector).value = value;
      field(selector).dispatchEvent(new InputEvent("input", { bubbles: true }));
    };
    fill("#name", "First idea");
    fill("#structuredQuestion_0", "First square");
    const box = editor.$$("#structuredQuestionContainer_1")!.shadowRoot!.querySelector("md-checkbox")!;
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    fill(".specifyInput", "private-code");
    await editor.customSubmit();
    await editor.updateComplete;
    return [editor.isConnected, !!editor.location, field("input[name=location]").value, field("#name").value,
      field("#structuredQuestion_0").value, field(".specifyInput").value,
      editor.$$("#structuredQuestionContainer_1")!.shadowRoot!.querySelector("md-checkbox")!.checked];
  }, coords);
  assert.equal(writes().length, 1);
  assert.deepEqual(JSON.parse(writes()[0].get("location")!), coords);
  assert.match(writes()[0].get("structuredAnswersJson")!, /private-code/);
  assert.deepEqual(cleared, [true, false, "", "", "", "", false]);
  await page.evaluate(async () => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    (editor.$$("#name") as HTMLInputElement).value = "Second idea";
    await editor.customSubmit();
  });
  assert.equal(writes().length, 1);
  await waitFor(page, ".validationMessage");
  await page.evaluate(async () => {
    const answer = window.findYP<HTMLInputElement>("#structuredQuestion_0")[0];
    answer.value = "Second square";
    answer.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await window.findYP<YpPostEdit>("yp-post-edit")[0].customSubmit();
  });
  assert.equal(writes().length, 2);
  assert.ok(!writes()[1].get("location"));
  assert.match(writes()[1].get("structuredAnswersJson")!, /Second square/);
  assert.doesNotMatch(writes()[1].toString(), /First|private-code/);
});

test("a password detail stays in the live idea while offline and is sent only on online retry", async t => {
  const { state, page, go } = await fixture(t);
  state.userId = 7;
  Object.assign(state.group.configuration, {
    structuredQuestionsJson: [{ uniqueId: "access", type: "checkboxes", text: "Access",
      checkboxes: [{ text: "Enter code", isSpecify: true, subType: "password" }] }],
    hideNewPointOnNewIdea: true,
  });
  await go("/group/1/new_post", ".specifyInput");
  await signedIn(page);
  await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0].liveQuestionIds.length === 1);
  await page.evaluate(async () => { await document.fonts.load("600 16px Poppins"); });
  const writes = () => state.requests.filter(r => r.url === "/api/pending/posts/1" && r.method === "POST");
  const secret = "private-test-answer";
  await page.setOfflineMode(true);
  try {
    await page.waitForFunction(() => !navigator.onLine);
    const result = await page.evaluate(async secret => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      const events: unknown[] = [];
      const record = (event: Event) => events.push((event as CustomEvent).detail);
      const types = ["yp-answer-content-changed", "yp-answer-content-changed-debounced", "yp-form-error"];
      types.forEach(type => document.addEventListener(type, record));
      try {
        const name = editor.$$("#name") as HTMLInputElement;
        name.value = "Crossing";
        name.dispatchEvent(new InputEvent("input", { bubbles: true }));
        const question = editor.$$("yp-structured-question-edit")!;
        Object.assign(question, { debounceTimeMs: 0 });
        const box = question.shadowRoot!.querySelector("md-checkbox")!;
        box.checked = true;
        box.dispatchEvent(new Event("change"));
        const detail = question.shadowRoot!.querySelector(".specifyInput") as HTMLInputElement;
        detail.value = secret;
        detail.dispatchEvent(new InputEvent("input", { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 0));
        await editor.customSubmit();
        return { events, retained: detail.value === secret, error: editor.validationErrorMessage,
          pending: window.appGlobals.offline.pending().length,
          persisted: [localStorage, sessionStorage].some(store => JSON.stringify(store).includes(secret)) };
      } finally {
        types.forEach(type => document.removeEventListener(type, record));
      }
    }, secret);
    assert.equal(JSON.stringify(result.events).includes(secret), false);
    assert.deepEqual(result.events.at(-1), { offline: true });
    assert.ok(result.events.length >= 3);
    assert.equal(result.pending, 0);
    assert.equal(result.persisted, false);
    assert.equal(result.retained, true);
    assert.match(result.error!, /offline/i);
    assert.equal(writes().length, 0);
    assert.equal(new URL(page.url()).pathname, "/group/1/new_post");
  } finally {
    await page.setOfflineMode(false);
  }
  await page.waitForFunction(() => navigator.onLine);
  await click(page, ".primarySaveButton md-filled-button", "yp-post-edit");
  await page.waitForFunction(() => location.pathname === "/post/44");
  assert.equal(writes().length, 1);
  assert.deepEqual(JSON.parse(new URLSearchParams(writes()[0].body).get("structuredAnswersJson")!), [
    { uniqueId: "access", value: "Enter code:" + secret },
  ]);
  assert.equal(await page.evaluate(secret =>
    [localStorage, sessionStorage].some(store => JSON.stringify(store).includes(secret)), secret), false);
});

test("offline ideas with a fixed title show visible answers after reload", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  Object.assign(state.group.configuration, {
    hideNameInputAndReplaceWith: "Street proposal",
    structuredQuestionsJson: [
      { uniqueId: "where", type: "textField", text: "<em>Street &amp; area</em>" },
      { uniqueId: "private", type: "textField", text: "Private question", hiddenToUser: true },
      { uniqueId: "agree", type: "checkbox", text: "Supports trial" },
      { uniqueId: "count", type: "numberField", text: "Cars" },
      { uniqueId: "private", type: "textField", text: "Public duplicate" },
    ],
  });
  await go("/group/1/new_post", "#structuredQuestion_0");
  await signedIn(page);
  await page.waitForFunction(() => window.findYP<YpPostEdit>("yp-post-edit")[0].liveQuestionIds.length === 5);
  await page.evaluate(async () => { await document.fonts.load("600 16px Poppins"); });
  await page.setOfflineMode(true);
  try {
    await page.waitForFunction(() => !navigator.onLine);
    await page.evaluate(async () => {
      const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
      for (const [selector, value] of [
        ["#structuredQuestion_0", "School <b>road</b>"], ["#structuredQuestion_1", "Hidden answer"],
        ["#structuredQuestion_3", "0"], ["#structuredQuestion_4", "Uncertain origin"],
      ]) {
        const input = window.findYP<HTMLInputElement>(selector, editor.shadowRoot!)[0];
        input.value = value;
        input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      }
      await editor.customSubmit();
    });
    await page.waitForFunction(() => window.appGlobals.offline.pending().length === 1);
  } finally {
    await page.setOfflineMode(false);
  }
  // No question configuration is available here. The saved preview must stand alone.
  await go("/domain/1", "button.review");
  await signedIn(page);
  await click(page, "button.review");
  const preview = await pendingPreview(page);
  assert.match(preview, /Street proposal/);
  assert.match(preview, /Street & area: School <b>road<\/b>/);
  assert.match(preview, /Supports trial: No/);
  assert.match(preview, /Cars: 0/);
  assert.doesNotMatch(preview, /Private question|Hidden answer|Public duplicate|Uncertain origin|postBaseId|structuredAnswersJson|uniqueId/);
  assert.equal(await page.evaluate(() => window.findYP("dialog[open] li p b").length), 0);
  const fields = new URLSearchParams(await page.evaluate(() => window.appGlobals.offline.pending()[0].body));
  assert.match(fields.get("structuredAnswersJson")!, /Hidden answer/);
});

test("an offline legacy idea keeps its answers and credits the author once on manual send", async t => {
  const { state, page, go } = await fixture(t);
  state.userId = 7;
  Object.assign(state.group.configuration, {
    structuredQuestions: "Where?,80,Why,120", hideNewPointOnNewIdea: true, maxNumberOfGroupVotes: 2,
  });
  await go("/group/1/new_post", "#structuredQuestion_1");
  await signedIn(page);
  // The pending banner uses a heavier font than the editor. Load it before
  // disconnecting so the offline transition only tests submission behavior.
  await page.evaluate(async () => { await document.fonts.load("600 16px Poppins"); });
  await page.setOfflineMode(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.evaluate(async () => {
    const editor = window.findYP<YpPostEdit>("yp-post-edit")[0];
    for (const [selector, value] of [
      ["#name", "Crossing"], ["#structuredQuestion_0", "School"], ["#structuredQuestion_1", "Light & shade"],
    ]) {
      const field = window.findYP<HTMLInputElement>(selector, editor.shadowRoot!)[0];
      field.value = value;
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
    await editor.customSubmit();
  });
  await page.waitForFunction(() => location.pathname === "/group/1" && window.appGlobals.offline.pending().length === 1);
  await page.setOfflineMode(false);
  await page.waitForFunction(() => navigator.onLine);
  const creations = () => state.requests.filter(r => r.url === "/api/pending/posts/1" && r.method === "POST");
  assert.equal(creations().length, 0);
  state.votes.set(42, { id: 8, post_id: 42, value: 1, user_id: 7, Post: { group_id: 1 } });
  await click(page, "button.review");
  assert.match(await pendingPreview(page), /New idea Group Safer streets #1 Crossing/);
  const draft = await page.evaluate(() => window.appGlobals.offline.pending()[0]);
  state.group.configuration.canAddNewPosts = false;
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => window.findYP("dialog[open] [role=status]")
    .some(node => node.textContent.includes("no longer allows this action")));
  assert.deepEqual(await page.evaluate(() => window.appGlobals.offline.pending()), [draft]);
  assert.equal(creations().length, 0);
  state.group.configuration.canAddNewPosts = true;
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => !window.appGlobals.offline.pending().length);
  assert.equal(creations().length, 1);
  const fields = new URLSearchParams(creations()[0].body);
  assert.equal(fields.get("structuredAnswers"), "School%!#xLight & shade");
  assert.equal(fields.get("description"), "Where?\nSchool\n\nWhy:\nLight & shade");
  await page.waitForFunction(() => window.findYP<YpPostsList>("yp-posts-list").some(list =>
    list.posts?.[0]?.id === 44 && list.postsCount === 4));
  assert.deepEqual(await page.evaluate(() => [
    window.appGlobals.cache.currentPostListForGroup[1]?.[0]?.name,
    window.appGlobals.cache.getPostCountsForGroup(1),
  ]), ["Crossing", 4]);
  assert.deepEqual(await page.evaluate(() => [
    window.appUser.endorsementPostsIndex[44]?.value, window.appUser.groupCurrentVoteCountIndex[1],
  ]), [1, 2]);
});

for (const change of ["account", "group"]) {
  test(`online arguments keep the draft when the ${change} changes before the write`, async t => {
    const { page, state, go } = await fixture(t, 1280, 920);
    state.userId = 7;
    state.posts[0].counter_points = 0;
    await go("/post/41", "#up_point");
    await signedIn(page);
    const draft = "More time to cross safely";
    await page.evaluate(text => {
      const field = window.findYP<HTMLInputElement>("#up_point")[0];
      field.value = text;
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }, draft);
    if (change === "account") state.userId = 8;
    else state.posts[0].group_id = 2;
    const attempted = page.waitForResponse(res => res.url().endsWith("/points/1") && res.request().method() === "POST");
    await click(page, ".submitButton[is-up]", "yp-post-points");
    const response = await attempted;
    assert.equal(response.status(), change === "account" ? 412 : 409);
    assert.equal(state.posts[0].counter_points, 0);
    await page.waitForFunction(() => !window.findYP<YpPostPoints>("yp-post-points")[0].addPointDisabled);
    assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#up_point")[0].value), draft);
    state.userId = 7;
    state.posts[0].group_id = 1;
    await click(page, ".submitButton[is-up]", "yp-post-points");
    await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 1);
    assert.equal(state.posts[0].counter_points, 1);
    assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#up_point")[0].value), "");
  });
}

test("an online argument reaches the replacement debate after switching to News and back", async t => {
  const { page, state, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  state.posts[0].counter_points = 0;
  await go("/post/41", "#up_point");
  await signedIn(page);
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 0);
  const old = await page.evaluateHandle(() => window.findYP<YpPostPoints>("yp-post-points")[0]);
  const path = "/api/pending/points/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const writing = page.waitForRequest(req => new URL(req.url()).pathname === path && req.method() === "POST");
  const saving = page.evaluate(el => el.addPoint("More shade", 1, undefined, undefined), old);
  const tab = (index: number) => page.evaluate(value => {
    window.findYP<HTMLElement & { selectedTab: number }>("yp-post")[0].selectedTab = value;
  }, index);
  try {
    await writing;
    await tab(1);
    await page.waitForFunction(el => !el.isConnected && !!window.findYP("#postNews").length, {}, old);
    await tab(0);
    await page.waitForFunction(el => {
      const current = window.findYP<YpPostPoints>("yp-post-points")[0];
      return current && current !== el && current.totalCount === 0;
    }, {}, old);
    await page.evaluate(() => { window.findYP<HTMLInputElement>("#up_point")[0].value = "Next argument"; });
  } finally {
    hold.resolve();
    await saving;
  }
  assert.deepEqual(await page.evaluate(() => {
    const debate = window.findYP<YpPostPoints>("yp-post-points")[0];
    return [debate.storedPoints?.map(point => point.content), debate.totalCount, debate.post.counter_points,
      (debate.$$("#up_point") as HTMLInputElement).value];
  }), [["More shade"], 1, 1, "Next argument"]);
  assert.equal(state.requests.filter(req => req.url === path && req.method === "POST").length, 1);
});

test("an argument confirmed after returning to the group is reconciled on the cached post", async t => {
  const { page, state, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  state.posts[0].counter_points = 0;
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  await click(page, "#mainArea");
  await waitFor(page, "#up_point");
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 0);
  const draft = "Provide shade near the crossing";
  await page.evaluate(text => {
    const field = window.findYP<HTMLInputElement>("#up_point")[0];
    field.value = text;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    window.findYP<HTMLInputElement>("#down_point")[0].value = "Keep this counterargument";
  }, draft);
  const path = "/api/pending/points/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const result = page.waitForResponse(res => new URL(res.url()).pathname === path);
  try {
    const writing = page.waitForRequest(req => new URL(req.url()).pathname === path && req.method() === "POST");
    await click(page, ".submitButton[is-up]", "yp-post-points");
    await writing;
    await page.goBack();
    await page.waitForFunction(() => location.pathname === "/group/1" &&
      !window.findYP("yp-post-points").length && !!window.findYP("yp-posts-list").length);
    // Read a page before the argument commits but delay installing it until
    // the detached debate has notified the group of its confirmed count.
    const firstCount = await page.evaluate(async () => {
      const list = window.findYP<YpPostsList>("yp-posts-list")[0];
      const api = window.serverApi, read = api.getGroupPosts;
      const ready = Promise.withResolvers<number>();
      api.getGroupPosts = async (...args) => {
        const loaded = await read.apply(api, args);
        api.getGroupPosts = read;
        const confirmed = Promise.withResolvers<void>();
        document.addEventListener("yp-debate-info", () => confirmed.resolve(), { once: true });
        ready.resolve(loaded.posts.find((post: YpPostData) => post.id === 41)!.counter_points);
        await confirmed.promise;
        return loaded;
      };
      void list.refreshGroupFromFilter();
      return ready.promise;
    });
    assert.equal(firstCount, 0);
  } finally {
    hold.resolve();
  }
  await (await result).json();
  await settle(page);
  const count = await page.evaluate(() => window.findYP<YpPostActions>("yp-post-actions")
    .find(actions => actions.checkVisibility() && actions.post.id === 41)?.post.counter_points);
  await click(page, "#mainArea");
  await waitFor(page, "#up_point");
  await settle(page);
  assert.deepEqual(await page.evaluate(() => {
    const debate = window.findYP<YpPostPoints>("yp-post-points")[0];
    return {
      text: window.findYP<HTMLInputElement>("#up_point")[0].value,
      other: window.findYP<HTMLInputElement>("#down_point")[0].value,
      content: debate.upPoints?.map(point => point.latestContent),
      count: debate.post.counter_points,
      tab: window.findYP("yp-post")[0].shadowRoot!.querySelector("md-secondary-tab")?.textContent.includes("(1)"),
    };
  }), { text: "", other: "Keep this counterargument", content: [draft], count: 1, tab: true });
  assert.equal(count, 1);
  assert.equal(state.requests.filter(req => req.url === path && req.method === "POST").length, 1);
});

for (const kind of ["post", "point"] as const) {
  test(`sending a queued ${kind} preserves the active idea editor until the author leaves`, async t => {
    const { page, state, go } = await fixture(t);
    state.userId = 7;
    state.posts[0].counter_points = 0;
    await go("/group/1", ".up-vote-icon");
    await signedIn(page);
    await page.evaluate(() => {
      history.pushState({}, "", "/group/1/new_post");
      window.dispatchEvent(new CustomEvent("location-changed"));
    });
    await waitFor(page, "yp-post-edit");
    const editor = await page.evaluateHandle(() => window.findYP<YpPostEdit>("yp-post-edit")[0]);
    assert.equal(await page.evaluate((el, kind) => {
      const name = el.$$("#name") as HTMLInputElement;
      name.value = "Unfinished crossing";
      name.dispatchEvent(new InputEvent("input", { bubbles: true }));
      return window.appGlobals.offline.save({
        kind, method: "POST", targetId: 1, summary: "Earlier draft",
        body: kind === "post" ? "name=Earlier+draft&description=Crossing"
          : JSON.stringify({ postId: 41, value: 1, content: "Earlier draft" }),
      }, 7);
    }, editor, kind), true);
    const groupLoads = () => state.requests.filter(row => row.url === "/api/groups/1").length;
    const postLoads = () => state.requests.filter(row => row.url.startsWith("/api/groups/1/posts/")).length;
    const before = groupLoads();
    const beforePosts = postLoads();
    await click(page, "button.review");
    await click(page, "li button", "yp-pending-submissions");
    await page.waitForFunction(() => !window.appGlobals.offline.pending().length);
    await settle(page);
    assert.deepEqual(await page.evaluate(el => [el.isConnected,
      (el.$$("#name") as HTMLInputElement).value, window.appGlobals.groupNeedsRefresh], editor),
    [true, "Unfinished crossing", true]);
    assert.equal(groupLoads(), before);
    await page.goBack();
    const id = kind === "post" ? 44 : 41;
    await page.waitForFunction(id => !window.appGlobals.groupNeedsRefresh &&
      window.findYP<YpPostsList>("yp-posts-list").some(list => list.posts?.some(post =>
        post.id === id && (id === 44 ? post.name === "Earlier draft" : post.counter_points === 1))), {}, id);
    await settle(page);
    assert.equal(groupLoads(), before + 1);
    assert.equal(postLoads(), beforePosts + 1);
  });
}

test("a cached desktop debate restores its arguments on a phone viewport", async t => {
  const { page, state, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  await page.evaluate(async () => {
    for (const value of [1, -1]) {
      await window.serverApi.addPoint(1, { postId: 41, value, content: value === 1 ? "More shade" : "Less sun" }, 7);
    }
  });
  await click(page, "#mainArea");
  await waitFor(page, "#up_point");
  const debate = await page.evaluateHandle(() => window.findYP<YpPostPoints>("yp-post-points")[0]);
  await page.waitForFunction(el => el.wide && el.totalCount === 2, {}, debate);
  const reads = () => state.requests.filter(row => row.url.startsWith("/api/posts/41/points")).length;
  const before = reads();
  await page.goBack();
  await page.waitForFunction(el => !el.isConnected && !!window.findYP("yp-posts-list").length, {}, debate);
  await page.setViewport({ width: 390, height: 844 });
  await click(page, "#mainArea");
  await page.waitForFunction(el => el.isConnected && !el.wide && el.points?.length === 2, {}, debate);
  assert.deepEqual(await debate.evaluate(el => el.points?.map(point => point.latestContent)), ["More shade", "Less sun"]);
  assert.equal(reads(), before);
  await debate.dispose();
});

test("sending a queued argument from the group updates the cached debate on return", async t => {
  const { page, state, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  state.posts[0].counter_points = 0;
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  await click(page, "#mainArea");
  await waitFor(page, "#up_point");
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 0);
  const debate = await page.evaluateHandle(() => window.findYP<YpPostPoints>("yp-post-points")[0]);
  assert.equal(await page.evaluate(el => {
    (el.$$("#down_point") as HTMLInputElement).value = "Unfinished counterargument";
    return window.appGlobals.offline.save({
      kind: "point", method: "POST", targetId: 1, summary: "More shade",
      body: JSON.stringify({ postId: 41, value: 1, content: "More shade" }),
    }, 7);
  }, debate), true);
  await page.goBack();
  await page.waitForFunction(el => !el.isConnected && !!window.findYP("yp-posts-list").length, {}, debate);
  await click(page, "button.review");
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => !window.appGlobals.offline.pending().length &&
    window.findYP<YpPostsList>("yp-posts-list").some(list => list.posts?.[0].counter_points === 1));
  await click(page, "#mainArea");
  await page.waitForFunction(el => el.isConnected && el.totalCount === 1, { timeout: 5000 }, debate);
  assert.deepEqual(await page.evaluate(el => [
    el.upPoints?.map(point => point.latestContent), (el.$$("#down_point") as HTMLInputElement).value,
    el.post.counter_points,
  ], debate), [["More shade"], "Unfinished counterargument", 1]);
  assert.equal(state.requests.filter(row => row.url === "/api/pending/points/1" && row.method === "POST").length, 1);
});

test("a queued argument appears on the open post as soon as its author sends it", async t => {
  const { state, page, go, logs } = await fixture(t, 1280, 920);
  state.userId = 7;
  state.posts[0].counter_points = 0;
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  await click(page, "#mainArea");
  await waitFor(page, "#down_point");
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 0);
  await page.evaluate(async () => { await document.fonts.load("600 16px Poppins"); });
  await page.setOfflineMode(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.evaluate(() => {
    const input = window.findYP<HTMLInputElement>("#down_point")[0];
    input.value = "Please consider another location for the crossing.";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
  await click(page, ".submitButton[is-down]", "yp-post-points");
  await page.waitForFunction(() => window.appGlobals.offline.pending().length === 1);
  await page.setOfflineMode(false);
  await page.waitForFunction(() => navigator.onLine);
  const writes = () => state.requests.filter(r => r.url === "/api/pending/points/1" && r.method === "POST");
  assert.equal(writes().length, 0);
  await page.evaluate(() => {
    window.findYP<HTMLInputElement>("#down_point")[0].value = "An unfinished second argument";
  });
  await click(page, "button.review");
  assert.match(await pendingPreview(page), /New argument · Against Group Safer streets #1 · Idea #41/);
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => !window.appGlobals.offline.pending().length);
  assert.equal(writes().length, 1);
  assert.deepEqual(await page.evaluate(() => {
    const debate = window.findYP<YpPostPoints>("yp-post-points")[0];
    return {
      postId: debate.post.id, count: debate.post.counter_points,
      badgeUpdated: window.findYP(".action-debate md-filled-tonal-icon-button")
        .some(button => button.checkVisibility() && button.getAttribute("aria-label")?.includes("(1)")),
      content: debate.downPoints?.map(p => p.latestContent),
      tabUpdated: window.findYP("yp-post")[0].shadowRoot!.querySelector("md-secondary-tab")?.textContent.includes("(1)"),
      draft: window.findYP<HTMLInputElement>("#down_point")[0].value,
    };
  }), {
    postId: 41, count: 1, content: ["Please consider another location for the crossing."],
    tabUpdated: true, badgeUpdated: true, draft: "An unfinished second argument",
  });
  // The virtualizer only renders rows in view. The pending panel must not
  // scroll the author away from a new draft when they send an earlier one.
  await page.evaluate(() => window.findYP("#listDown")[0].scrollIntoView({ block: "center" }));
  await page.waitForFunction(() => window.findYP("#listDown yp-point").some(el => el.checkVisibility()));
  await page.goBack();
  await page.waitForFunction(() => location.pathname === "/group/1" && !window.appGlobals.groupNeedsRefresh &&
    window.findYP<YpPostActions>("yp-post-actions").some(actions =>
      actions.checkVisibility() && actions.post.id === 41 && actions.post.counter_points === 1));
  assert.equal(logs.some(line => line.includes("Can't find element to refresh #groupPage")), false);
});

test("a session switch during the last group check cannot publish another account's idea", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  await go("/domain/1", "yp-domain");
  await signedIn(page);
  const saved = await page.evaluate(() => {
    const queue = window.appGlobals.offline;
    queue.save({ kind: "post", targetId: 1, method: "POST", summary: "Draft", body: "name=Draft" }, 7);
    return queue.pending()[0];
  });
  const count = state.posts.length;
  const path = "/api/groups/1/configuration";
  let release!: () => void;
  state.holdResponses.set(path, new Promise<void>(resolve => { release = resolve; }));
  const checking = page.waitForRequest(req => new URL(req.url()).pathname === path);
  const send = () => page.evaluate(item => window.appGlobals.offline.send(item), saved);
  const first = send();
  try {
    await checking;
    state.userId = 8; // Another tab changes the session, leaving this tab's appUser untouched.
  } finally {
    release();
    state.holdResponses.delete(path);
  }
  const result = await first;
  assert.equal(state.posts.length, count);
  assert.equal(result, "account");
  assert.equal(await page.evaluate(() => window.appUser.user?.id), 7);
  assert.deepEqual(await page.evaluate(() => window.appGlobals.offline.pending()), [saved]);
  state.userId = 7;
  assert.equal(await send(), "sent");
  assert.equal(state.posts.length, count + 1);
  assert.equal(state.posts[0].user_id, 7);
  assert.deepEqual(state.requests.filter(r => r.method === "POST" && r.url.endsWith("/posts/1"))
    .map(r => r.url), ["/api/pending/posts/1", "/api/pending/posts/1"]);
});

test("pending work survives failed sign-out and is private to the signed-in account", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  await site.go("/group/1", ".up-vote-icon");
  await signedIn(page);
  await page.setOfflineMode(true);
  await page.waitForFunction(() => !navigator.onLine);
  await click(page, ".up-vote-icon");
  await waitFor(page, "button.review");
  const pending = () => page.evaluate(() => window.appGlobals.offline.pending());
  const [saved] = await pending();
  assert.equal(saved.ownerId, 7);
  assert.equal(saved.kind, "vote");
  assert.equal(await page.evaluate(() => window.appUser.logout()), false);
  assert.equal(await page.evaluate(() => window.appUser.user?.id), 7);
  await page.setOfflineMode(false);
  await page.waitForFunction(() => navigator.onLine);
  state.rejectLogout = true;
  assert.equal(await page.evaluate(() => window.appUser.logout()), false);
  assert.equal(await page.evaluate(() => window.appUser.user?.id), 7);
  state.rejectLogout = false;
  state.userId = 8;
  await click(page, "button.review");
  assert.match(await pendingPreview(page), /Vote idea up Group Safer streets #1 · Idea #41/);
  await click(page, ".buttons button", "yp-pending-submissions");
  await page.waitForFunction(() =>
    window.findYP('[role="status"]', window.findYP("yp-pending-submissions")[0].shadowRoot!)[0]?.textContent?.trim()
  );
  assert.equal(state.requests.some(r => r.url.endsWith("/endorse")), false);
  await page.evaluate(() => window.appUser.checkLogin(true));
  assert.deepEqual(await pending(), []);
  assert.equal(await page.evaluate(() => !!window.findYP("button.review").length), false);
  state.userId = 7;
  await page.evaluate(() => window.appUser.checkLogin(true));
  await click(page, "button.review");
  state.rejectVotes = true;
  await click(page, ".buttons button", "yp-pending-submissions");
  await waitFor(page, "dialog[open] .warning");
  assert.equal((await pending())[0].status, "unconfirmed");
  await capture(page, "review-pending");
  state.rejectVotes = false;
  await click(page, ".buttons button", "yp-pending-submissions");
  await page.waitForFunction(() => window.appGlobals.offline.pending().length === 0);
  assert.deepEqual(state.requests.filter(r => r.url.endsWith("/endorse")).map(r => r.body),
    [saved.body, saved.body]);
  const reloaded = page.waitForNavigation({ waitUntil: "domcontentloaded" });
  await page.evaluate(() => { void window.appUser.logout(); });
  await reloaded;
  await waitFor(page, ".up-vote-icon");
  assert.equal(state.userId, 0);
  assert.equal(await page.evaluate(() => window.appUser.loggedIn()), false);
});

test("two tabs without Web Locks can claim an idea or argument revision only once", async t => {
  const site = await fixture(t);
  const { page, state, origin } = site;
  state.userId = 7;
  await site.go("/domain/1", "yp-domain");
  const other = await site.newPage();
  await other.goto(origin + "/domain/1", { waitUntil: "domcontentloaded" });
  const tabs = [page, other];
  for (const tab of tabs) {
    await signedIn(tab);
    await tab.evaluate(() => {
      Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    });
  }
  for (const kind of ["post", "point"] as const) {
    const saved = await page.evaluate(async kind => {
      const queue = window.appGlobals.offline;
      await queue.save({ kind, targetId: 1, method: "POST", summary: "More shade",
        body: kind === "post" ? "name=More+shade" : JSON.stringify({ postId: 41, value: 1, content: "More shade" }),
      }, 7);
      return queue.pending()[0];
    }, kind);
    await other.waitForFunction(() => window.appGlobals.offline.pending().length === 1);
    // Hold both preflights until both tabs have read the original revision.
    const path = "/api/groups/1/configuration";
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const reading = tabs.map(tab => tab.waitForRequest(req => new URL(req.url()).pathname === path));
    const sends = tabs.map(tab => tab.evaluate(item => window.appGlobals.offline.send(item), saved));
    try {
      await Promise.all(reading);
    } finally {
      hold.resolve();
      state.holdResponses.delete(path);
    }
    assert.deepEqual((await Promise.all(sends)).sort(), ["changed", "sent"]);
    assert.equal(state.requests.filter(r => r.method === "POST" && r.url === "/api/pending/" + kind + "s/1").length, 1);
    for (const tab of tabs) await tab.waitForFunction(() => window.appGlobals.offline.pending().length === 0);
  }
});

test("a second tab without Web Locks cannot resend or discard an in-flight unconfirmed revision", async t => {
  const site = await fixture(t);
  const { page, state, origin } = site;
  state.userId = 7;
  await site.go("/domain/1", "yp-domain");
  const other = await site.newPage();
  await other.goto(origin + "/domain/1", { waitUntil: "domcontentloaded" });
  for (const tab of [page, other]) {
    await signedIn(tab);
    await tab.evaluate(() => {
      Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    });
  }
  for (const kind of ["post", "point"] as const) {
    const saved = await page.evaluate(async kind => {
      const queue = window.appGlobals.offline;
      await queue.save({ kind, targetId: 1, method: "POST", summary: "One idea",
        body: kind === "post" ? "name=One+idea" : JSON.stringify({ postId: 41, value: 1, content: "One idea" }),
      }, 7);
      return queue.pending()[0];
    }, kind);
    const path = "/api/pending/" + kind + "s/1";
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const posting = page.waitForRequest(req => new URL(req.url()).pathname === path && req.method() === "POST");
    const first = page.evaluate(item => window.appGlobals.offline.send(item), saved);
    try {
      await posting;
      await other.waitForFunction(() => window.appGlobals.offline.pending()[0]?.status === "unconfirmed");
      const attempt = await other.evaluate(() => window.appGlobals.offline.pending()[0]);
      assert.notEqual(attempt.revision, saved.revision);
      const result = await other.evaluate(item => Promise.race([
        (async () => {
          const queue = window.appGlobals.offline;
          return [await queue.discard(item), await queue.send(item)];
        })(),
        new Promise(resolve => setTimeout(() => resolve("waited for send"), 2500)),
      ]), attempt);
      assert.deepEqual(result, [false, "changed"]);
      assert.deepEqual(await other.evaluate(() => window.appGlobals.offline.pending()), [attempt]);
    } finally {
      hold.resolve();
      state.holdResponses.delete(path);
      await first;
    }
    assert.equal(await first, "sent");
    await other.waitForFunction(() => !window.appGlobals.offline.pending().length);
    assert.equal(state.requests.filter(r => r.method === "POST" && r.url === path).length, 1);
  }
});

test("closing the sender without Web Locks leaves an interrupted argument available for review", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  await site.go("/domain/1", "yp-domain");
  const sender = await site.newPage();
  await sender.goto(site.origin + "/domain/1", { waitUntil: "domcontentloaded" });
  for (const tab of [page, sender]) {
    await signedIn(tab);
    await tab.evaluate(() => {
      Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    });
  }
  await sender.evaluate(async () => {
    const queue = window.appGlobals.offline;
    await queue.save({ kind: "point", targetId: 1, method: "POST", summary: "More trees",
      body: JSON.stringify({ postId: 41, value: 1, content: "More trees" }),
    }, 7);
    const started = Promise.withResolvers<void>();
    const fetch = window.fetch;
    window.fetch = (url, options) => {
      if (url !== "/api/pending/points/1") return fetch(url, options);
      started.resolve();
      return new Promise<Response>(() => {});
    };
    void queue.send(queue.pending()[0]);
    await started.promise;
  });
  await page.waitForFunction(() => window.appGlobals.offline.pending()[0]?.status === "unconfirmed");
  await sender.close();
  const writes = () => state.requests.filter(r => r.url === "/api/pending/points/1" && r.method === "POST");
  assert.equal(writes().length, 0);
  const delivery = await page.evaluate(async () => {
    const queue = window.appGlobals.offline;
    const [item] = queue.pending();
    return [item.status, await queue.send(item), queue.pending().length];
  });
  assert.deepEqual(delivery, ["unconfirmed", "sent", 0]);
  assert.equal(writes().length, 1);
});

test("a confirmed idea stays out of review across tabs and reloads when local storage is read-only", async t => {
  const { page, state, go, newPage, origin } = await fixture(t);
  state.userId = 7;
  await go("/domain/1", "yp-domain");
  await signedIn(page);
  const peer = await newPage();
  await peer.goto(origin + "/domain/1", { waitUntil: "domcontentloaded" });
  await signedIn(peer);
  const [status, remaining, attempt] = await page.evaluate(async () => {
    const queue = window.appGlobals.offline;
    await queue.save({ kind: "post", targetId: 1, method: "POST", summary: "Shade", body: "name=Shade" }, 7);
    const [reviewed] = queue.pending();
    const fetch = window.fetch;
    const { setItem, removeItem } = Storage.prototype;
    window.fetch = async (url, options) => {
      const response = await fetch(url, options);
      if (url === "/api/pending/posts/1") {
        Storage.prototype.removeItem = function (key) {
          if (this === localStorage && key === reviewed.key) throw new DOMException("Read-only", "SecurityError");
          return removeItem.call(this, key);
        };
        Storage.prototype.setItem = function (key, value) {
          if (this === localStorage && key === reviewed.key) throw new DOMException("Read-only", "SecurityError");
          return setItem.call(this, key, value);
        };
      }
      return response;
    };
    try {
      const sent = await queue.send(reviewed);
      return [sent, queue.pending().length, JSON.parse(localStorage.getItem(reviewed.key)!) as YpPendingSubmission] as const;
    } finally {
      window.fetch = fetch;
      Storage.prototype.setItem = setItem;
      Storage.prototype.removeItem = removeItem;
    }
  });
  assert.deepEqual([status, remaining, attempt.status], ["sent", 0, "unconfirmed"]);
  // An open peer receives the confirmation, and a fresh tab must also catch
  // the receipt before sending even if it never received the broadcast.
  await peer.waitForFunction(() => !window.appGlobals.offline.pending().length);
  const fresh = await newPage();
  await fresh.goto(origin + "/domain/1", { waitUntil: "domcontentloaded" });
  await signedIn(fresh);
  for (const tab of [peer, fresh]) {
    assert.deepEqual(await tab.evaluate(async item => {
      const queue = window.appGlobals.offline;
      return [await queue.send(item), queue.pending().length];
    }, attempt), ["changed", 0]);
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await signedIn(page);
  assert.deepEqual(await page.evaluate(async item => {
    const queue = window.appGlobals.offline;
    return [queue.pending().length, await queue.send(item)];
  }, attempt), [0, "changed"]);
  assert.equal(state.requests.filter(r => r.method === "POST" && r.url === "/api/pending/posts/1").length, 1);
});

for (const locks of [true, false]) {
  test(`a second tab can replace an in-flight vote using ${locks ? "Web Locks" : "IndexedDB"}`, async t => {
    const { go, page, state, newPage, origin } = await fixture(t);
    state.userId = 7;
    await go("/domain/1", "yp-domain");
    const other = await newPage();
    await other.goto(origin + "/group/1", { waitUntil: "domcontentloaded" });
    for (const tab of [page, other]) {
      await signedIn(tab);
      if (!locks) await tab.evaluate(() => {
        Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
      });
    }
    await waitFor(other, ".down-vote-icon");
    const original = await page.evaluate(async () => {
      const queue = window.appGlobals.offline;
      await queue.save({ kind: "vote", method: "POST", groupId: 1, targetId: 41, summary: "Crossing",
        body: JSON.stringify({ post_id: 41, value: 1 }) }, 7);
      return queue.pendingVote(41)!;
    });
    const path = "/api/pending/posts/41/endorse";
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const issued = page.waitForRequest(req => new URL(req.url()).pathname === path);
    const sending = page.evaluate(item => window.appGlobals.offline.send(item), original);
    try {
      await issued;
      await other.waitForFunction(() => window.appGlobals.offline.pendingVote(41)?.status === "unconfirmed");
      await other.setOfflineMode(true);
      await other.waitForFunction(() => !navigator.onLine);
      await click(other, ".down-vote-icon");
      await waitFor(other, ".voteStatus[saved]");
      await page.waitForFunction(() => window.appGlobals.offline.pendingVote(41)?.status === "pending", { polling: 50 });
    } finally {
      hold.resolve();
      await sending;
    }
    assert.equal(await sending, "sent");
    for (const tab of [page, other]) {
      const saved = await tab.evaluate(() => window.appGlobals.offline.pendingVote(41)!);
      assert.equal(JSON.parse(saved.body).value, -1);
      assert.equal(saved.status, "pending");
      assert.notEqual(saved.revision, original.revision);
    }
    assert.deepEqual(state.requests.filter(r => r.url === path).map(r => JSON.parse(r.body).value), [1]);
  });
}

test("two tabs reviewing the same uncertain vote make only one request per reviewed revision", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  state.rejectVotes = true;
  await site.go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const other = await site.newPage();
  await other.goto(site.origin + "/group/1", { waitUntil: "domcontentloaded" });
  await signedIn(other);
  assert.equal(await page.evaluate(() => window.appGlobals.offline.save({
    kind: "vote", targetId: 41, groupId: 1, method: "POST",
    body: JSON.stringify({ post_id: 41, value: 1 }), summary: "Crossing",
  }, 7)), true);
  await other.waitForFunction(() => window.appGlobals.offline.pending().length === 1);
  for (let attempt = 0; attempt < 3; attempt++) {
    const [saved] = await page.evaluate(() => window.appGlobals.offline.pending());
    assert.equal(saved.status, attempt === 0 ? "pending" : "unconfirmed");
    state.rejectVotes = attempt < 2;
    const results = await Promise.all([page, other].map(tab => tab.evaluate(
      item => window.appGlobals.offline.send(item), saved
    )));
    assert.deepEqual(results.sort(), ["changed", state.rejectVotes ? "failed" : "sent"]);
    assert.equal(state.requests.filter(r => r.url.endsWith("/endorse")).length, attempt + 1);
  }
  for (const tab of [page, other]) {
    await tab.waitForFunction(() => !window.findYP("button.review").length, { polling: 50 });
    assert.deepEqual(await tab.evaluate(() => window.appGlobals.offline.pending()), []);
  }
});

test("discard cannot erase a submission while another tab is sending it", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  state.rejectVotes = true;
  await site.go("/domain/1", "yp-domain");
  await signedIn(page);
  const other = await site.newPage();
  await other.goto(site.origin + "/domain/1", { waitUntil: "domcontentloaded" });
  await signedIn(other);
  for (const kind of ["vote", "point"] as const) {
    const path = kind === "vote" ? "/api/pending/posts/41/endorse" : "/api/pending/points/1";
    const saved = await page.evaluate(async kind => {
      const queue = window.appGlobals.offline;
      await queue.save(kind === "vote" ? {
        kind, targetId: 41, groupId: 1, method: "POST",
        body: JSON.stringify({ post_id: 41, value: 1 }), summary: "Crossing",
      } : {
        kind, targetId: 1, method: "POST",
        body: JSON.stringify({ postId: 41, value: 1, content: "School access" }), summary: "School access",
      }, 7);
      return queue.pending()[0];
    }, kind);
    let release!: () => void;
    state.holdResponses.set(path, new Promise<void>(resolve => { release = resolve; }));
    const writing = page.waitForRequest(req => new URL(req.url()).pathname === path && req.method() === "POST");
    const sending = page.evaluate(item => window.appGlobals.offline.send(item), saved);
    try {
      await writing;
      await other.waitForFunction(() => window.appGlobals.offline.pending()[0]?.status === "unconfirmed");
      const attempt = await other.evaluate(() => window.appGlobals.offline.pending()[0]);
      assert.notEqual(attempt.revision, saved.revision);
      const discarded = await other.evaluate(item => Promise.race([
        window.appGlobals.offline.discard(item),
        new Promise(resolve => setTimeout(() => resolve("waited for send"), 2000)),
      ]), attempt);
      assert.equal(discarded, false);
      assert.deepEqual(await other.evaluate(() => window.appGlobals.offline.pending()), [attempt]);
    } finally {
      release();
      state.holdResponses.delete(path);
      await sending;
    }
    if (kind === "vote") {
      assert.equal(await sending, "failed");
      assert.equal(await other.evaluate(() => {
        const queue = window.appGlobals.offline;
        return queue.discard(queue.pending()[0]);
      }), true);
      // The discard completes in the other tab. Wait for the browser to
      // propagate its storage change back to the original sender.
      await page.waitForFunction(key => localStorage.getItem(key) === null, {}, saved.key);
    } else {
      assert.equal(await sending, "sent");
    }
    assert.deepEqual(await page.evaluate(() => window.appGlobals.offline.pending()), []);
  }
});

test("a move after review retains the pending argument and shows the new destination", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  await go("/domain/1", "yp-domain");
  await signedIn(page);
  const saved = await page.evaluate(() => {
    const queue = window.appGlobals.offline;
    queue.save({
      kind: "point", method: "POST", targetId: 1, groupName: "Safer streets", summary: "Better access",
      body: JSON.stringify({ postId: 41, value: 1, content: "Better access" }),
    }, 7);
    return queue.pending()[0];
  });
  const post = state.posts[0];
  const count = post.counter_points;
  const path = "/api/pending/points/1";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  await click(page, "button.review");
  const writing = page.waitForRequest(req => new URL(req.url()).pathname === path);
  try {
    await click(page, "li button", "yp-pending-submissions");
    const request = await writing;
    assert.equal(request.headers()["x-yp-pending-group"], "1");
    post.group_id = 2;
    post.Group = { ...state.group, id: 2, name: "Moved group" };
  } finally {
    hold.resolve();
  }
  await page.waitForFunction(() => window.appGlobals.offline.pending()[0]?.targetId === 2);
  assert.match(await pendingPreview(page), /Moved group #2 · Idea #41/);
  const [moved] = await page.evaluate(() => window.appGlobals.offline.pending());
  assert.equal(moved.status, "pending");
  assert.equal(moved.body, saved.body);
  assert.equal(await page.evaluate(item => window.appGlobals.offline.send(item), saved), "changed");
  assert.equal(post.counter_points, count);
  assert.equal(state.requests.filter(r => r.url.startsWith("/api/pending/")).length, 1);
});

test("a moved idea shows the new group for review before sending a saved argument", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  await go("/domain/1", "yp-domain");
  await signedIn(page);
  const original = await page.evaluate(() => {
    const queue = window.appGlobals.offline;
    queue.save({
      kind: "point", targetId: 8, groupName: "Old group", method: "POST", summary: "A safer junction",
      body: JSON.stringify({ postId: 41, value: 1, content: "A safer junction" }),
    }, 7);
    return queue.pending()[0];
  });
  await click(page, "button.review");
  assert.match(await pendingPreview(page), /New argument · For Group Old group #8 · Idea #41/);
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => window.findYP("li bdi", window.findYP("yp-pending-submissions")[0].shadowRoot!)
    .some(element => element.textContent === "Safer streets #1"));
  assert.doesNotMatch(await pendingPreview(page), /Old group|#8/);
  const writes = () => state.requests.filter(item => item.url.startsWith("/api/pending/points/") && item.method === "POST");
  assert.equal(writes().length, 0);
  assert.equal(await page.evaluate(saved => window.appGlobals.offline.send(saved), original), "changed");
  state.group.configuration.disableDebate = true;
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => window.findYP("dialog[open] [role=status]")
    .some(node => node.textContent.includes("no longer allows this action")));
  assert.equal(writes().length, 0);
  assert.equal(await page.evaluate(() => window.appGlobals.offline.pending()[0].status), "pending");
  state.group.configuration.disableDebate = false;
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => !window.appGlobals.offline.pending().length);
  assert.deepEqual(writes(), [{ method: "POST", url: "/api/pending/points/1", body: original.body }]);
  assert.equal(state.requests.filter(item => item.url === "/api/posts/41").length, 3);
});

test("reviewing a saved vote on another page respects lowered and removed limits", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  state.group.configuration.maxNumberOfGroupVotes = 2;
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  await page.setOfflineMode(true);
  await page.waitForFunction(() => !navigator.onLine);
  await click(page, ".up-vote-icon");
  await waitFor(page, "button.review");
  await page.setOfflineMode(false);
  await page.waitForFunction(() => navigator.onLine);
  state.group.configuration.maxNumberOfGroupVotes = "1";
  state.votes.set(42, { id: 8, post_id: 42, value: 1, user_id: 7, Post: { group_id: 1 } });
  await go("/domain/1", "button.review");
  await signedIn(page);
  const send = () => page.evaluate(() => {
    const queue = window.appGlobals.offline;
    return queue.send(queue.pending()[0]);
  });
  assert.equal(await send(), "limit");
  assert.equal(state.requests.some(r => r.url.endsWith("/endorse")), false);
  assert.equal(await page.evaluate(() => window.appGlobals.offline.pending()[0].status), "pending");

  // Another vote now exhausts even the limit originally saved on this device.
  state.votes.set(43, { id: 9, post_id: 43, value: 1, user_id: 7, Post: { group_id: 1 } });
  state.group.configuration.maxNumberOfGroupVotes = null;
  assert.equal(await send(), "sent");
  assert.equal(await page.evaluate(() => window.appUser.groupCurrentVoteCountIndex[1]), 3);
  assert.equal(state.requests.filter(r => r.url === "/api/groups/1/configuration").length, 2);
  assert.equal(state.requests.filter(r => r.url.endsWith("/endorse")).length, 1);
});

for (const replayFirst of [true, false]) {
  test(`an unlimited group keeps the newer online vote with the ${replayFirst ? "replay" : "online vote"} first`, async t => {
    const site = await fixture(t);
    const { page, state } = site;
    state.userId = 7;
    state.group.configuration.maxNumberOfGroupVotes = "0";
    await site.go("/group/1", ".up-vote-icon");
    await signedIn(page);
    const other = await site.newPage();
    await other.goto(site.origin + "/domain/1", { waitUntil: "domcontentloaded" });
    await signedIn(other);
    const saved = await other.evaluate(async () => {
      const queue = window.appGlobals.offline;
      await queue.save({ kind: "vote", method: "POST", groupId: 1, targetId: 41, summary: "School crossing",
        body: JSON.stringify({ post_id: 41, value: 1 }) }, 7);
      return queue.pending()[0];
    });
    await page.bringToFront();
    const path = "/api/pending/posts/41/endorse";
    const held = Promise.withResolvers<void>();
    state.holdResponses.set(path, held.promise);
    const replay = () => other.evaluate(item => window.appGlobals.offline.send(item), saved);
    const online = () => page.evaluate(() => window.findYP<YpPostActions>("yp-post-actions")
      .find(card => card.post.id === 41 && !card.onlyShowDebate)!.generateEndorsement(-1));
    const issued = (replayFirst ? other : page).waitForRequest(req => new URL(req.url()).pathname === path);
    const first = replayFirst ? replay() : online();
    let second!: ReturnType<typeof replay> | ReturnType<typeof online>;
    try {
      await issued;
      // Only the first write is held. An uncoordinated second write would overtake it.
      state.holdResponses.delete(path);
      second = replayFirst ? online() : replay();
      await Promise.race([second, page.waitForFunction(async () => (await navigator.locks.query()).pending?.some(
        lock => lock.name === "yp-pending-v2-7-group-1"), { timeout: 4000 })]);
    } finally {
      held.resolve();
    }
    assert.deepEqual(await Promise.all([first, second]), replayFirst ? ["sent", undefined] : [undefined, "changed"]);
    assert.deepEqual(state.requests.filter(row => row.url === path).map(row => JSON.parse(row.body).value),
      replayFirst ? [1, -1] : [-1]);
    assert.equal(state.votes.get(41)?.value, -1);
    assert.deepEqual(await page.evaluate(() => window.appGlobals.offline.pending()), []);
    assert.deepEqual(await page.evaluate(() => {
      const card = window.findYP<YpPostActions>("yp-post-actions").find(control => control.post.id === 41)!;
      return [card.endorseValue, card.post.counter_endorsements_up, card.post.counter_endorsements_down];
    }), [-1, 24, 3]);
  });
}

test("a delayed list page preserves a saved vote and the next undo uses the confirmed total", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const totals = await page.evaluate(async () => {
    const queue = window.appGlobals.offline;
    await queue.save({ kind: "vote", method: "POST", targetId: 41, groupId: 1, summary: "School crossing",
      body: JSON.stringify({ post_id: 41, value: 1 }) }, 7);
    const list = window.findYP<YpPostsList>("yp-posts-list")[0];
    const api = window.serverApi, read = api.getGroupPosts;
    let before: number | undefined;
    let result: string | undefined;
    api.getGroupPosts = async (...args) => {
      const loaded = await read.apply(api, args);
      before = loaded.posts[0].counter_endorsements_up;
      // The page has already been read. A saved vote finishes before it is installed.
      result = await queue.send(queue.pending()[0]);
      return loaded;
    };
    try {
      await list.refreshGroupFromFilter();
      await list.updateComplete;
      return [before, result, list.posts?.[0].counter_endorsements_up,
        window.appGlobals.cache.currentPostListForGroup[1][0].counter_endorsements_up];
    } finally {
      api.getGroupPosts = read;
    }
  });
  assert.deepEqual(totals, [24, "sent", 25, 25]);
  await waitFor(page, ".up-vote-icon");
  const undo = await page.evaluate(async () => {
    const card = window.findYP<YpPostActions>("yp-post-actions").find(row => row.post.id === 41 && !row.onlyShowDebate)!;
    await card.generateEndorsement(1);
    return [card.endorseValue, card.post.counter_endorsements_up, window.appGlobals.cache.postItemsCache[41].counter_endorsements_up];
  });
  assert.deepEqual(undo, [0, 24, 24]);
  assert.equal(state.posts[0].counter_endorsements_up, 24);
  assert.deepEqual(state.requests.filter(row => row.url.endsWith("/endorse")).map(row => row.method), ["POST", "DELETE"]);
});

test("a pending removal cannot undo a different device's newer vote at write time", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  const vote = { id: 7, post_id: 41, value: 1, user_id: 7, Post: { group_id: 1 } };
  state.votes.set(41, vote);
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const saved = await page.evaluate(async () => {
    const queue = window.appGlobals.offline;
    await queue.save({ kind: "vote", method: "DELETE", targetId: 41, groupId: 1, summary: "School crossing",
      body: JSON.stringify({ post_id: 41, value: 1 }) }, 7);
    return queue.pending()[0];
  });
  const path = "/api/pending/posts/41/endorse";
  const hold = Promise.withResolvers<void>();
  state.holdResponses.set(path, hold.promise);
  const issued = page.waitForRequest(req => req.method() === "DELETE" && new URL(req.url()).pathname === path);
  const sending = page.evaluate(item => window.appGlobals.offline.send(item), saved);
  try {
    await issued;
    state.votes.set(41, { ...vote, value: -1 });
    state.posts[0].counter_endorsements_up--;
    state.posts[0].counter_endorsements_down++;
  } finally {
    hold.resolve();
  }
  assert.equal(await sending, "changed");
  assert.deepEqual(await page.evaluate(() => window.appGlobals.offline.pending()), [saved]);
  assert.equal(state.votes.get(41)?.value, -1);
  assert.equal(state.posts[0].counter_endorsements_down, 3);
  assert.equal(await page.evaluate(item => window.appGlobals.offline.send(item), saved), "changed");
  assert.equal(state.requests.filter(row => row.url === path).length, 1);
});

test("a list reload between vote persistence and acknowledgement keeps the server totals", async t => {
  const { page, state, go } = await fixture(t);
  state.userId = 7;
  await go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const counts = await page.evaluate(async () => {
    const list = window.findYP<YpPostsList>("yp-posts-list")[0];
    const control = window.findYP<YpPostActions>("yp-post-actions").find(row => row.post.id === 41 && !row.onlyShowDebate)!;
    const original = control.post;
    const api = window.serverApi, vote = api.endorsePost;
    let replacement: YpPostData | undefined;
    let before: number | undefined;
    api.endorsePost = async (...args) => {
      const result = await vote.apply(api, args);
      // The server has counted this vote. Hold back its acknowledgement
      // while the same idea is loaded into a new list row.
      await list.refreshGroupFromFilter();
      await list.updateComplete;
      replacement = list.posts!.find(post => post.id === 41)!;
      before = replacement.counter_endorsements_up;
      return result;
    };
    try {
      await control.generateEndorsement(1);
      const cache = window.appGlobals.cache;
      return [before, replacement !== original, original.counter_endorsements_up,
        replacement?.counter_endorsements_up, cache.postItemsCache[41].counter_endorsements_up,
        cache.currentPostListForGroup[1].find(post => post.id === 41)?.counter_endorsements_up];
    } finally {
      api.endorsePost = vote;
    }
  });
  assert.equal(state.posts[0].counter_endorsements_up, 25);
  assert.deepEqual(counts, [25, true, 25, 25, 25, 25]);
  assert.equal(state.requests.filter(row => row.url.endsWith("/endorse")).length, 1);
});

test("a pending switch uses the downvote total another tab just changed", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  state.posts[0].counter_endorsements_down = 5;
  await site.go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const other = await site.newPage();
  await other.goto(site.origin + "/group/1", { waitUntil: "domcontentloaded" });
  await signedIn(other);
  await waitFor(other, ".up-vote-icon");
  await other.evaluate(() => window.findYP<YpPostActions>("yp-post-actions")
    .find(card => card.post.id === 41 && !card.onlyShowDebate)!.generateEndorsement(-1));
  assert.equal(state.posts[0].counter_endorsements_down, 6);
  await page.bringToFront();
  // This tab has not refreshed its selection or totals since the downvote.
  const saved = await page.evaluate(async () => {
    const queue = window.appGlobals.offline;
    await queue.save({ kind: "vote", targetId: 41, groupId: 1, method: "POST",
      body: JSON.stringify({ post_id: 41, value: 1 }), summary: "School crossing" }, 7);
    return queue.pending()[0];
  });
  assert.equal(await page.evaluate(item => window.appGlobals.offline.send(item), saved), "sent");
  assert.equal(state.posts[0].counter_endorsements_down, 5);
  assert.deepEqual(await page.evaluate(() => {
    const card = window.findYP<YpPostActions>("yp-post-actions").find(row => row.post.id === 41 && !row.onlyShowDebate)!;
    return [card.endorseValue, card.post.counter_endorsements_up, card.post.counter_endorsements_down];
  }), [1, 25, 5]);
});

test("two tabs converge on recorded vote totals without repeating a vote or removal", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  state.group.configuration.maxNumberOfGroupVotes = 2;
  const post = state.posts[0];
  post.counter_endorsements_up = post.counter_endorsements_down = 0;
  await site.go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const other = await site.newPage();
  await other.goto(site.origin + "/group/1", { waitUntil: "domcontentloaded" });
  await signedIn(other);
  await waitFor(other, ".up-vote-icon");
  const cast = (tab: Page, value: number) => tab.evaluate(async value => {
    const card = window.findYP<YpPostActions>("yp-post-actions").find(row => row.post.id === 41 && !row.onlyShowDebate)!;
    await card.generateEndorsement(value);
    await card.updateComplete;
    return [card.endorseValue, card.post.counter_endorsements_up, card.post.counter_endorsements_down];
  }, value);
  for (const value of [1, 1, -1, -1]) {
    const current = await cast(other, value);
    assert.deepEqual(current, [state.votes.get(41)!.value, post.counter_endorsements_up, post.counter_endorsements_down]);
    const writes = state.requests.filter(row => row.url.endsWith("/endorse")).length;
    assert.deepEqual(await cast(page, value), current);
    assert.equal(state.requests.filter(row => row.url.endsWith("/endorse")).length, writes);
  }
  assert.deepEqual(state.requests.filter(row => row.url.endsWith("/endorse")).map(row => row.method),
    ["POST", "DELETE", "POST", "DELETE"]);
});

test("pending votes reconcile the other tab's selection and disable both directions at the limit", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  state.group.configuration.maxNumberOfGroupVotes = 2;
  await site.go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const other = await site.newPage();
  await other.goto(site.origin + "/group/1", { waitUntil: "domcontentloaded" });
  await signedIn(other);
  await click(other, ".up-vote-icon");
  await other.waitForFunction(() => window.appUser.endorsementPostsIndex[41]?.value === 1);
  await page.bringToFront();
  const results = await page.evaluate(async () => {
    const offline = window.appGlobals.offline;
    for (const [id, value] of [[42, 1], [43, -1]]) {
      await offline.save({
        kind: "vote", groupId: 1, targetId: id, groupVoteLimit: 2, method: "POST",
        body: JSON.stringify({ post_id: id, value }), summary: "Idea " + id,
      }, 7);
    }
    const send = (id: number) => offline.send(offline.pending().find(item => item.targetId === id)!);
    const up = await send(42);
    const used = window.appUser.groupCurrentVoteCountIndex[1];
    const down = await send(43);
    return { up, used, down, pending: offline.pending().map(item => item.targetId) };
  });
  assert.deepEqual(results, { up: "sent", used: 2, down: "limit", pending: [43] });
  const buttons = await page.evaluate(() => window.findYP<YpPostActions>("yp-post-actions")
    .filter(el => !el.onlyShowDebate)
    .map(el => [
      el.post.id, el.endorseValue,
      el.shadowRoot!.querySelector(".up-vote-icon")!.hasAttribute("disabled"),
      el.shadowRoot!.querySelector(".down-vote-icon")!.hasAttribute("disabled"),
    ]));
  assert.deepEqual(buttons, [[41, 1, false, false], [42, 1, false, false], [43, 0, true, true]]);
  assert.equal(state.requests.filter(r => r.url.endsWith("/endorse")).length, 2);
});

for (const first of ["post", "vote"] as const) {
  test(`pending ideas and votes share the last allowance across tabs when the ${first} goes first`, async t => {
    const site = await fixture(t);
    const { page, state } = site;
    state.userId = 7;
    state.group.configuration.maxNumberOfGroupVotes = 1;
    await site.go("/domain/1", "yp-domain");
    await signedIn(page);
    const other = await site.newPage();
    await other.goto(site.origin + "/domain/1", { waitUntil: "domcontentloaded" });
    await signedIn(other);
    const saved = await page.evaluate(async () => {
      const queue = window.appGlobals.offline;
      queue.save({ kind: "post", method: "POST", targetId: 1, summary: "Draft", body: "name=Draft" }, 7);
      await queue.save({ kind: "vote", method: "POST", targetId: 41, groupId: 1, summary: "Crossing",
        body: JSON.stringify({ post_id: 41, value: 1 }) }, 7);
      return queue.pending();
    });
    const path = first === "post" ? "/api/pending/posts/1" : "/api/pending/posts/41/endorse";
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const writing = page.waitForRequest(req => new URL(req.url()).pathname === path);
    const send = (tab: Page, draft: YpPendingSubmission) =>
      tab.evaluate(item => window.appGlobals.offline.send(item), draft);
    const firstWrite = send(page, saved.find(item => item.kind === first)!);
    const remaining = saved.find(item => item.kind !== first)!;
    let secondWrite!: ReturnType<typeof send>;
    try {
      await writing;
      secondWrite = send(other, remaining);
      await other.waitForFunction(async () => (await navigator.locks.query()).pending?.some(
        lock => lock.name?.startsWith("yp-pending-")), { timeout: 4000 });
    } finally {
      hold.resolve();
    }
    assert.deepEqual(await Promise.all([firstWrite, secondWrite]), ["sent", "limit"]);
    assert.equal(state.votes.size, 1);
    assert.deepEqual(state.requests.filter(r => r.url.startsWith("/api/pending/")).map(r => r.url), [path]);
    assert.deepEqual(await other.evaluate(() => window.appGlobals.offline.pending()), [remaining]);
  });
}

for (const ideaFirst of [true, false]) {
  test(`online votes and pending ideas share the last vote across tabs with the ${ideaFirst ? "idea" : "vote"} first`, async t => {
    const site = await fixture(t);
    const { page, state } = site;
    state.userId = 7;
    state.group.configuration.maxNumberOfGroupVotes = "1";
    await site.go("/group/1", ".up-vote-icon");
    await signedIn(page);
    const other = await site.newPage();
    await other.goto(site.origin + "/domain/1", { waitUntil: "domcontentloaded" });
    await signedIn(other);
    const draft = await other.evaluate(() => {
      const queue = window.appGlobals.offline;
      queue.save({ kind: "post", method: "POST", targetId: 1, summary: "Draft", body: "name=Draft" }, 7);
      return queue.pending()[0];
    });
    await page.bringToFront();
    const postPath = "/api/pending/posts/1";
    const votePath = "/api/pending/posts/41/endorse";
    const path = ideaFirst ? postPath : votePath;
    const hold = Promise.withResolvers<void>();
    state.holdResponses.set(path, hold.promise);
    const send = () => other.evaluate(item => window.appGlobals.offline.send(item), draft);
    const vote = () => page.evaluate(() => window.findYP<YpPostActions>("yp-post-actions")
      .find(control => control.post.id === 41 && !control.onlyShowDebate)!.generateEndorsement(1));
    const issued = (ideaFirst ? other : page).waitForRequest(req => new URL(req.url()).pathname === path);
    const first = ideaFirst ? send() : vote();
    let second!: ReturnType<typeof send> | ReturnType<typeof vote>;
    try {
      await issued;
      second = ideaFirst ? vote() : send();
      await page.waitForFunction(async () => (await navigator.locks.query()).pending?.some(
        lock => lock.name?.startsWith("yp-pending-")), { timeout: 4000 });
    } finally {
      hold.resolve();
    }
    assert.deepEqual(await Promise.all([first, second]), ideaFirst ? ["sent", undefined] : [undefined, "limit"]);
    assert.equal(state.votes.size, 1);
    assert.deepEqual(state.requests.filter(r => [postPath, votePath].includes(r.url)).map(r => r.url), [path]);
    assert.deepEqual(await other.evaluate(() => window.appGlobals.offline.pending()), ideaFirst ? [] : [draft]);
    assert.deepEqual(await page.evaluate(() => {
      const control = window.findYP<YpPostActions>("yp-post-actions").find(item => item.post.id === 41)!;
      return [window.appUser.groupCurrentVoteCountIndex[1], control.isEndorsed, control.votingStateDisabled];
    }), [1, !ideaFirst, ideaFirst]);
  });
}

test("two tabs cannot spend the last group vote twice while reviewing offline work", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  state.group.configuration.maxNumberOfGroupVotes = 1;
  await site.go("/group/1", ".up-vote-icon");
  await signedIn(page);
  const other = await site.newPage();
  await other.goto(site.origin + "/group/1", { waitUntil: "domcontentloaded" });
  await signedIn(other);
  const saved = await page.evaluate(async () => {
    for (const id of [41, 42]) await window.appGlobals.offline.save({
      kind: "vote", targetId: id, groupId: 1, groupVoteLimit: 1, method: "POST",
      body: JSON.stringify({ post_id: id, value: 1 }), summary: "Idea " + id,
    }, 7);
    return window.appGlobals.offline.pending();
  });
  assert.equal(saved.length, 2);
  const results = await Promise.all([page, other].map((tab, index) =>
    tab.evaluate(item => window.appGlobals.offline.send(item), saved[index])));
  assert.deepEqual(results.sort(), ["limit", "sent"]);
  const left = await page.evaluate(() => window.appGlobals.offline.pending());
  assert.equal(left.length, 1);
  assert.equal(left[0].status, "pending");
  await page.bringToFront();
  await click(page, "button.review");
  await click(page, "li button", "yp-pending-submissions");
  await page.waitForFunction(() => window.findYP("dialog[open] [role=status]")
    .some(el => el.textContent.includes("used all your votes")));
  await capture(page, "vote-limit");
  assert.equal(state.requests.filter(r => r.url.endsWith("/endorse")).length, 1);
});

test("community folders open from the domain, a shared link and the Back button", async t => {
  const site = await fixture(t);
  const { page } = site;
  const folder = 'a[href="/community/3"]';
  const community = 'a[href="/community/2"]';
  await site.go("/domain/1", 'a[href$="/3"]');
  assert.ok(await page.evaluate(css => window.findYP(css).length > 0, folder), "Folder URL must work on the server");
  await checkScreen(page, "domain");
  await click(page, folder);
  await waitFor(page, community);
  assert.equal(new URL(page.url()).pathname, "/community/3");
  assert.equal(await page.evaluate(() => window.findYP(".createFab").length), 0);
  await checkScreen(page, "folder");
  await click(page, community);
  await waitFor(page, 'a[href="/group/1"]');
  await checkScreen(page, "community");
  await page.goBack();
  await waitFor(page, community);
  assert.equal(new URL(page.url()).pathname, "/community/3");
  const sharedUrl = page.url();
  const folderRequests = () => site.state.requests.filter(r => r.url === "/api/communities/3/communityFolders").length;
  const beforeReload = folderRequests();
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitFor(page, community);
  assert.ok(folderRequests() > beforeReload);
  const tab = await site.newPage();
  assert.equal((await fetch(sharedUrl)).status, 200);
  await tab.goto(sharedUrl + "?source=share", { waitUntil: "domcontentloaded" });
  await waitFor(tab, community);
  assert.equal(new URL(tab.url()).pathname, "/community/3");
  assert.equal(new URL(tab.url()).search, "?source=share");
  assert.ok(folderRequests() >= beforeReload + 2);
});

test("Back keeps the selected community visible in a long folder", async t => {
  const { state, page, go } = await fixture(t);
  state.folderCommunities.unshift(...Array.from({ length: 31 }, (_, i) =>
    ({ ...state.community, id: i + 4, name: "District " + i })));
  const child = 'a[href="/community/2"]';
  await go("/community/3", 'a[href="/community/4"]');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await click(page, child);
  await waitFor(page, 'a[href="/group/1"]');
  await page.goBack();
  await page.waitForFunction(css => {
    const rect = window.findYP(css)[0]?.getBoundingClientRect();
    return rect && rect.top < innerHeight && rect.bottom > 0 && scrollY > 0;
  }, {}, child);
  assert.equal(new URL(page.url()).pathname, "/community/3");
});

test("opening a group from a community applies the current participation settings", async t => {
  const { state, page, go } = await fixture(t);
  await go("/community/2", 'a[href="/group/1"]');
  state.group.configuration.hideNewPost = true;
  state.group.configuration.canVote = false;
  await click(page, 'a[href="/group/1"]');
  await waitFor(page, ".up-vote-icon");
  assert.equal(await page.evaluate(() => window.findYP("yp-post-card-add").length), 0);
  assert.equal(await page.evaluate(() =>
    (window.findYP<YpGroup>("yp-group")[0].collection as YpGroupData).configuration.canVote), false);
});

test("project lists keep long titles and controls within tablet and desktop widths", async t => {
  const site = await fixture(t, 768, 960);
  const { page, state } = site;
  state.group.name = "Fußgängerverkehrsanlagen und Straßensicherheitsverbesserungen";
  state.group.counter_users = 1342567;
  await site.go("/community/2", 'a[href="/group/1"]');
  for (const [width, name] of [[768, "community-tablet"], [1280, "community-wide"], [320, "community-narrow"]] as const) {
    await page.setViewport({ width, height: 960 });
    await settle(page);
    await checkScreen(page, name);
    const card = await page.evaluate(() => {
      const link = window.findYP('a[href="/group/1"]')[0].getBoundingClientRect();
      return { left: link.left, right: link.right };
    });
    assert.ok(card.left >= 0 && card.right <= width, JSON.stringify(card));
  }
});

for (const early of [false, true]) {
  test(`returning to a survey follows the original send when it settles ${early ? "during" : "after"} loading`, async t => {
    const { go, page, state } = await fixture(t);
    state.userId = 7;
    state.group.configuration.structuredQuestionsJson = [
      { type: "textField", uniqueId: "where", text: "Where?", required: true },
    ];
    const path = "/api/pending/groups/1/survey";
    const sending = Promise.withResolvers<void>(), loading = Promise.withResolvers<void>();
    state.holdResponses.set(path, sending.promise);
    await go("/survey/1", "#structuredQuestion_0");
    await page.evaluate(() => window.findYP("#structuredQuestion_0")[0].focus());
    await page.keyboard.type("School gate");
    const issued = page.waitForRequest(req => new URL(req.url()).pathname === path);
    try {
      await click(page, "#submitButton", "yp-survey-group");
      await issued;
      await page.evaluate(() => {
        history.pushState({}, "", "/survey/2");
        window.dispatchEvent(new CustomEvent("location-changed"));
      });
      await page.waitForFunction(() => window.findYP<YpSurveyGroup>("yp-survey-group")[0]?.surveyGroup?.id === 2);
      assert.equal(await page.evaluate(() => window.findYP<HTMLButtonElement>("#submitButton")[0].disabled), false);
      const get = "/api/groups/1/survey";
      if (early) state.holdResponses.set(get, loading.promise);
      const returning = page.waitForRequest(req => new URL(req.url()).pathname === get);
      await page.evaluate(() => history.back());
      await returning;
      if (early) {
        sending.resolve();
        await page.waitForFunction(() => localStorage.getItem("yp-survey-v2-7-1") === null);
      } else {
        await page.waitForFunction(() => window.findYP<HTMLInputElement>("#structuredQuestion_0")[0]?.value === "School gate");
        assert.equal(await page.evaluate(() => {
          const button = window.findYP<HTMLButtonElement>("#submitButton")[0];
          button.click();
          return button.disabled;
        }), true);
      }
    } finally {
      sending.resolve();
      loading.resolve();
    }
    await waitFor(page, ".surveyCompleted");
    const submissions = state.requests.filter(req => req.url === path);
    assert.equal(submissions.length, 1);
    assert.deepEqual(JSON.parse(submissions[0].body), { structuredAnswers: [{ uniqueId: "where", value: "School gate" }] });
  });
}

for (const owner of [7, "anonymous"] as const) {
  test(`a direct survey link restores and submits the ${owner === 7 ? "account" : "signed-out"} draft on reload`, async t => {
    const { go, page, state } = await fixture(t);
    state.userId = owner === 7 ? owner : 0;
    state.group.configuration.structuredQuestionsJson = [
      { type: "textField", uniqueId: "where", text: "Where should we add a crossing?", required: true },
    ];
    await go("/survey/1", "#structuredQuestion_0");
    await page.evaluate(() => window.findYP("#structuredQuestion_0")[0].focus());
    await page.keyboard.type("School gate");
    await page.waitForFunction(id => {
      const storage = id === "anonymous" ? sessionStorage : localStorage;
      return storage.getItem("yp-survey-v2-" + id + "-1")?.includes("School gate");
    }, {}, owner);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() =>
      window.findYP<HTMLInputElement>("#structuredQuestion_0")[0]?.value === "School gate");
    await click(page, "#submitButton", "yp-survey-group");
    await waitFor(page, ".surveyCompleted");
    const submissions = state.requests.filter(req => req.url === "/api/pending/groups/1/survey");
    assert.equal(submissions.length, 1);
    assert.equal(JSON.parse(submissions[0].body).structuredAnswers[0].value, "School gate");
    assert.equal(await page.evaluate(id => {
      const storage = id === "anonymous" ? sessionStorage : localStorage;
      return storage.getItem("yp-survey-v2-" + id + "-1");
    }, owner), null);
  });
}

test("direct chart links show four labeled measures and update without loading analytics", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  Object.assign(state.group.configuration, {
    isDataVisualizationGroup: true,
    dataForVisualizationJson: {
      overallTargetPercent: 75, overallActualPercent: 62, yearTargetPercent: 50, yearActualPercent: 30,
      overallTargetAmount: 225, overallActualAmount: 186, currentYear: "2026",
      overallColor: "#367770", yearColor: "#6D538C", yearTargetAmount: 50, yearActualAmount: 30,
    },
  });
  await site.go("/group_data_viz/1", ".ring");
  await checkScreen(page, "charts");
  assert.deepEqual(await page.evaluate(() => window.findYP("circle.amount")
    .map(circle => [circle.getAttribute("stroke-dasharray"), circle.getAttribute("pathLength")])),
    [["75 100", "100"], ["62 100", "100"], ["50 100", "100"], ["30 100", "100"]]);
  await page.evaluate(() => {
    const chart = window.findYP<HTMLElement & { group: YpGroupData }>("yp-data-visualization")[0];
    const group = structuredClone(chart.group);
    group.configuration.dataForVisualizationJson!.yearActualPercent = 120;
    chart.group = group;
  });
  await page.waitForFunction(() => window.findYP(".ring")[3].textContent.includes("120%"));
  assert.equal(await page.evaluate(() => window.findYP("circle.amount")[3].getAttribute("stroke-dasharray")), "100 100");
  assert.equal(await page.evaluate(() => !!customElements.get("yp-promotion-app")), false);
});

test("unknown routes give visitors a way home", async t => {
  const site = await fixture(t);
  await site.go("/no-such-view/8", '#missingPage a[href="/"]');
  await checkScreen(site.page, "not-found");
  assert.match(await site.page.evaluate(() => window.findYP("#missingPage h1")[0].textContent), /couldn’t find/);
});

test("a new worker lets visitors finish their work before reloading", async t => {
  const site = await fixture(t, 320, 780);
  const { page, state } = site;
  await site.go("/group/1", ".up-vote-icon");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.equal(await page.evaluate(() => window.findYP("#reloadApp").length), 0);
  await page.evaluate(() => { window.findYP<HTMLInputElement>("#searchInput")[0].value = "unsent"; });
  async function update() {
    state.workerRevision++;
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await waitFor(page, "#reloadApp");
  }
  await update();
  await checkScreen(page, "update");
  await click(page, "#dismissUpdate");
  await page.waitForFunction(() => window.findYP("#reloadApp").length === 0);
  assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#searchInput")[0].value), "unsent");
  await update();
  await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded" }), click(page, "#reloadApp")]);
  await waitFor(page, ".up-vote-icon");
  assert.equal(await page.evaluate(() => window.findYP("#reloadApp").length), 0);
});

test("the worker caches versioned assets only and serves the offline page only on navigation", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  state.userId = 7;
  await site.go("/group/1", ".up-vote-icon");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const paths = await page.evaluate(async () => {
    const script = performance.getEntriesByType("resource").find(r => r.name.endsWith(".js"))!.name;
    await fetch(script);
    await fetch(script + "?private=1");
    await fetch("/api/users/loggedInUser/isloggedin");
    await fetch("/api/groups/1/search/trees");
    const names = await caches.keys();
    const cached = await Promise.all(names.map(async name => (await caches.open(name)).keys()));
    return { script, urls: cached.flat().map(request => request.url), names };
  });
  assert.equal(paths.names.length, 1);
  assert.match(paths.names[0], /^yrpri-client-assets-[a-f0-9]{12}$/);
  assert.ok(paths.urls.includes(paths.script));
  assert.ok(paths.urls.every(url => !url.endsWith(".html")));
  assert.ok(paths.urls.every(url => !url.includes("/api/") && !url.includes("?")));
  // Cut off the loopback server itself. Chrome can keep a service worker
  // online when only the page target is emulating offline mode.
  site.close();
  assert.equal(await page.evaluate(async () => (await fetch("/api/users/loggedInUser/isloggedin"))
    .status).catch(() => "offline"), "offline");
  await page.reload({ waitUntil: "domcontentloaded" });
  // Chrome may not expose service-worker navigations as Puppeteer responses.
  assert.equal(await page.evaluate(() =>
    (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).responseStatus
  ), 503);
  assert.match(await page.title(), /Offline/);
  assert.equal(await page.evaluate(() => document.querySelector("yp-app")), null);
  await capture(page, "offline");
});

test("authors can record after posting text and switch media after cancelling an upload", async t => {
  const { state, page, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  Object.assign(state.group.configuration, { allowPointAudioUploads: true, allowPointVideoUploads: true });
  await go("/post/41", "#up_point");
  await signedIn(page);
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 0);
  const visible = () => page.evaluate(() => ["audio", "video"].map(kind =>
    window.findYP("#" + kind + "FileUploadUp")[0].shadowRoot!.querySelector("#button")!.checkVisibility()));
  assert.deepEqual(await visible(), [true, true]);
  await page.evaluate(() => window.findYP("#up_point")[0].shadowRoot!.querySelector("textarea")!.focus());
  await page.keyboard.type("Safer crossings");
  await page.waitForFunction(() => window.findYP(".submitButton[is-up]")[0].checkVisibility());
  assert.deepEqual(await visible(), [false, false]);
  await click(page, ".submitButton[is-up]", "yp-post-points");
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 1);
  assert.deepEqual(await visible(), [true, true]);
  for (const kind of ["audio", "video"]) {
    const host = "#" + kind + "FileUploadUp";
    const upload = Promise.withResolvers<void>();
    state.holdResponses.set("/api/" + kind + "s/1/createAndGetPreSignedUploadUrl", upload.promise);
    try {
      await page.evaluate((selector, kind) => {
        const control = window.findYP<YpFileUpload>(selector)[0];
        control._dataFromMediaRecorder(new File(["recording"], "clip.mp4", { type: kind + "/mp4" }));
      }, host, kind);
      await click(page, ".statusRow > md-icon-button", host);
      assert.deepEqual(await visible(), [true, true]);
    } finally {
      upload.resolve();
    }
  }
  assert.equal(state.uploads.length, 0);
});

test("a typed argument waits for its recording and can still cancel or submit it", async t => {
  const { state, page, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  Object.assign(state.group.configuration, { allowPointAudioUploads: true, allowPointVideoUploads: true });
  await go("/post/41", "#up_point");
  await signedIn(page);
  const writes = () => state.requests.filter(row => row.method === "POST" && row.url === "/api/pending/points/1");
  for (const kind of ["video", "audio"]) {
    const host = "#" + kind + "FileUploadUp";
    const hold = Promise.withResolvers<void>();
    const path = "/api/" + kind + "s/9/startTranscodingLoggedIn";
    state.holdResponses.set(path, hold.promise);
    try {
      const processing = page.waitForRequest(req => new URL(req.url()).pathname === path);
      await page.evaluate((selector, kind) => {
        const upload = window.findYP<YpFileUpload>(selector)[0];
        upload._dataFromMediaRecorder(new File(["recording"], "clip.mp4", { type: kind + "/mp4" }));
      }, host, kind);
      await processing;
      await page.evaluate(() => window.findYP("#up_point")[0].shadowRoot!.querySelector("textarea")!.focus());
      await page.keyboard.type("New crossing");
      await settle(page);
      const status = await page.evaluate(selector => {
        const upload = window.findYP(selector)[0].shadowRoot!;
        const button = window.findYP<HTMLButtonElement>(".submitButton[is-up]")[0];
        button.click();
        const field = window.findYP("#up_point")[0].getBoundingClientRect();
        const row = upload.querySelector(".statusRow")!.getBoundingClientRect();
        return [button.disabled, upload.querySelector("md-linear-progress")!.checkVisibility(),
          upload.querySelector(".statusRow > md-icon-button")!.checkVisibility(), row.top >= field.bottom];
      }, host);
      assert.deepEqual(status, [true, true, true, true]);
      assert.equal(writes().length, 0);
      if (kind === "video") {
        const cancel = await page.evaluateHandle(selector =>
          window.findYP(selector)[0].shadowRoot!.querySelector<HTMLElement>(".statusRow > md-icon-button")!, host);
        await cancel.click();
        await cancel.dispose();
        await page.waitForFunction(() => !window.findYP<YpPostPoints>("yp-post-points")[0].videoUploadStartedUp);
        assert.equal(await page.evaluate(() => window.findYP<HTMLInputElement>("#up_point")[0].value), "New crossing");
        await page.evaluate(() => {
          const field = window.findYP<HTMLInputElement>("#up_point")[0];
          field.value = "";
          field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        });
      }
    } finally {
      hold.resolve();
    }
  }
  await click(page, ".submitButton[is-up]", "yp-post-points");
  await page.waitForFunction(() => window.findYP<YpPostPoints>("yp-post-points")[0].totalCount === 1);
  assert.equal(writes().length, 1);
  const { content, audioId, videoId } = JSON.parse(writes()[0].body);
  assert.deepEqual([content, audioId, videoId], ["New crossing", 9, undefined]);
  assert.equal(await page.evaluate(() => window.findYP<YpPostPoints>("yp-post-points")[0].uploadedAudioUpId), undefined);
});

test("a group recording limit stored as a string stops the argument camera automatically", async t => {
  const { state, page, go } = await fixture(t, 1280, 920);
  state.userId = 7;
  Object.assign(state.group.configuration, { allowPointVideoUploads: true, videoPointUploadLimitSec: "1" });
  await go("/post/41", "#videoFileUploadUp");
  await signedIn(page);
  await click(page, "#button", "#videoFileUploadUp");
  const recorder = "yp-media-recorder";
  await page.waitForFunction(() => window.findYP("yp-media-recorder").some(el =>
    el.shadowRoot?.querySelector("dialog")?.open));
  assert.equal(await page.evaluate(() =>
    window.findYP<YpMediaRecorder>("yp-media-recorder")[0].recordSecondsLeft), 1);
  if (firefox && !(await page.evaluate(() => window.MediaRecorder?.isTypeSupported("video/mp4")))) {
    await click(page, "#cancel", recorder);
    t.diagnostic("Checked the configured duration in the file fallback");
    return;
  }
  await click(page, "#enable", recorder);
  await click(page, "#record", recorder);
  await page.waitForFunction(() => {
    const dialog = window.findYP<YpMediaRecorder>("yp-media-recorder")[0];
    return dialog.recordSecondsLeft === 0 && !dialog.isRecording && !!dialog.recordedData?.size;
  });
  assert.equal(state.uploads.length, 0);
  await click(page, "#cancel", recorder);
});

for (const kind of ["audio", "video"] as const) {
  test(kind + " recorder supports MP4 preview and upload or offers a file when unavailable", async t => {
    const site = await fixture(t);
    const { page, state } = site;
    state.userId = 7;
    await site.go("/group/1", ".up-vote-icon");
    await signedIn(page);
    const recorder = "yp-media-recorder";
    await page.evaluate(async kind => {
      const upload = document.createElement("yp-file-upload") as YpFileUpload;
      upload.id = "captureUpload";
      upload.audioUpload = kind === "audio";
      upload.videoUpload = kind === "video";
      upload.group = window.findYP<YpGroup>("yp-group")[0].collection as YpGroupData;
      upload.containerType = "posts";
      upload.uploadLimitSeconds = 30;
      document.body.append(upload);
      await upload.updateComplete;
    }, kind);
    // The Chrome simulation must exercise real encoding. Firefox builds
    // without native MP4 support must leave the normal picker available.
    if (firefox && !(await page.evaluate(kind => window.MediaRecorder?.isTypeSupported(kind + "/mp4"), kind))) {
      await click(page, "#button", "#captureUpload");
      await waitFor(page, "yp-media-recorder");
      await page.waitForFunction(() => window.findYP("#uploadFile").some(el => el.checkVisibility()));
      assert.equal(await page.evaluate(() => {
        const root = window.findYP("yp-media-recorder")[0].shadowRoot!;
        return !root.querySelector("#enable") && !!root.querySelector('[role="alert"]');
      }), true);
      await capture(page, kind + "-file");
      await click(page, "#cancel", recorder);
      assert.equal(state.uploads.length, 0);
      t.diagnostic(kind + " MP4 unavailable, verified file picker fallback");
      return;
    }
    async function start() {
      await click(page, "#button", "#captureUpload");
      await click(page, "#enable", recorder);
      await click(page, "#record", recorder);
      return page.evaluateHandle(() => window.findYP<YpMediaRecorder>("yp-media-recorder")[0]
        .mediaStream!.getTracks());
    }
    const cancelled = await start();
    await click(page, "#cancel", recorder);
    assert.equal(await cancelled.evaluate(tracks => tracks.every(track => track.readyState === "ended")), true);
    assert.equal(state.uploads.length, 0);
    const active = await start();
    await delay(650);
    await click(page, "#pause", recorder);
    await click(page, "#pause", recorder);
    await delay(450);
    await click(page, "#stop", recorder);
    await page.waitForFunction(kind => {
      const preview = window.findYP<HTMLMediaElement>("#" + kind + "Previewer")[0];
      return preview?.readyState >= 2 && preview.duration > 0 && !preview.error;
    }, {}, kind);
    assert.equal(await active.evaluate(tracks => tracks.every(track => track.readyState === "ended")), true);
    const byteLength = await page.evaluate(() =>
      window.findYP<YpMediaRecorder>("yp-media-recorder")[0].recordedData!.size);
    assert.ok(byteLength > 1000);
    await capture(page, kind + "-preview");
    await click(page, "#send", recorder);
    await page.waitForFunction(() =>
      (document.getElementById("captureUpload") as YpFileUpload).transcodingComplete);
    assert.equal(state.requests.filter(r => r.url.endsWith("/getTranscodingJobStatus")).length, 2);
    assert.equal(state.uploads.length, 1);
    const [upload] = state.uploads;
    assert.equal(upload.kind, kind);
    assert.equal(upload.contentType, kind + "/mp4");
    assert.equal(upload.bytes.length, byteLength);
    assert.equal(upload.bytes.subarray(4, 8).toString(), "ftyp");
    assert.equal(await page.evaluate(() => window.appDialogs.loadingDialogOpen), false);
    await Promise.all([cancelled.dispose(), active.dispose()]);
  });
}

for (const feature of ["yp-post", "yp-post-edit", "yp-dialog-ratings"]) {
  test("retries a failed " + feature + " download without reloading", async t => {
    const site = await fixture(t);
    const { page, state } = site;
    const path = featurePath(feature);
    state.failAssets.add(path);
    state.userId = 7;
    if (feature === "yp-dialog-ratings") {
      state.group.configuration.customRatings = [{ name: "Benefit", numberOf: 5, emoji: "⭐" }];
      await site.go("/group/1", "yp-post-ratings-info");
      await click(page, "button", "yp-post-ratings-info");
    } else {
      await site.go(feature === "yp-post" ? "/post/41" : "/group/1/new_post", ".retryFeature");
    }
    await waitFor(page, ".retryFeature");
    const before = await page.evaluate(() => performance.timeOrigin);
    assert.equal(await page.evaluate(() => window.appDialogs.loadingDialogOpen), false);
    assert.equal(await page.evaluate(tag => !!customElements.get(tag), feature), false);
    if (feature === "yp-dialog-ratings") await capture(page, "retry-ratings");
    state.failAssets.clear();
    await click(page, ".retryFeature");
    await waitFor(page, feature);
    await page.waitForFunction(() => !window.findYP(".retryFeature").length);
    assert.equal(await page.evaluate(() => performance.timeOrigin), before);
    assert.equal(await page.evaluate(() => window.appDialogs.loadingDialogOpen), false);
    assert.equal(state.requestedAssets.filter(url => url === path).length, 2);
  });
}

for (const [name, width, locale] of [
  ["narrow", 320, "en"], ["enlarged", 390, "en"], ["rtl", 390, "ar"],
  ["categories", 360, "is"], ["long", 320, "de"], ["dark", 390, "en"],
  ["contrast", 390, "en"],
] as const) {
  test(name + " group keeps controls usable within the viewport", async t => {
    const site = await fixture(t, width, 844);
    const { state, page } = site;
    await page.evaluateOnNewDocument((name, locale) => {
      localStorage.setItem("yp-user-locale", locale);
      if (name === "dark") localStorage.setItem("md3-yp-dark-mode", "true");
      if (name === "contrast") localStorage.setItem("md3-yp-high-contrast-mode", "true");
    }, name, locale);
    if (locale !== "en") {
      state.group.Categories.push({ id: 21, name: locale === "ar" ? "مسارات المشاة" : "Lýsing og öryggi gangandi vegfarenda" });
    }
    if (name === "long") {
      state.group.name = "Fußgängerverkehrsanlagen und Straßensicherheitsverbesserungen";
      state.posts[0].name = "Verkehrssicherheitsverbesserungen für Fußgänger auf dem Schulweg";
    }
    if (name === "rtl") {
      state.group.name = "شوارع أكثر أمانًا";
      state.group.objectives = "ما التحسينات التي ينبغي أن نموّلها هذا العام؟ صوّت لأولوياتك أو اقترح فكرة.";
      state.posts[0].name = "إضافة معبر للمشاة بجوار المدرسة";
      state.posts[0].description = "ساعدوا الأطفال على عبور التقاطع المزدحم بأمان.";
    }
    await site.go("/group/1", ".up-vote-icon");
    if (locale !== "en") await waitFor(page, "#categoriesMenu");
    if (name === "enlarged") {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = "200%";
        window.appGlobals.theme.largeFont = true;
        document.dispatchEvent(new CustomEvent("yp-large-font", { detail: true }));
      });
      await settle(page);
    }
    const titleVisible = await page.evaluate(() =>
      window.findYP(".collection-name")[0].getBoundingClientRect().top >=
      window.findYP(".top-app-bar")[0].getBoundingClientRect().bottom);
    if (name === "enlarged") {
      await capture(page, "enlarged-heading");
      // At 200% type the list starts outside the virtualizer's render window.
      await scrollToSearch(page);
    }
    await checkScreen(page, name);
    const metrics = await page.evaluate(() => {
      const box = (css: string) => window.findYP(css)[0].getBoundingClientRect();
      const inside = (css: string) => box(css).left >= -1 && box(css).right <= innerWidth + 1;
      const separate = (first: string, second: string) =>
        box(first).right <= box(second).left || box(second).right <= box(first).left;
      return {
        locale: document.documentElement.lang, direction: document.documentElement.dir,
        category: window.findYP("#categoriesMenu")[0]?.getAttribute("label"),
        categoryText: window.findYP("#categoriesMenu")[0]?.shadowRoot?.querySelector("#label")?.textContent,
        categoryExpected: window.findYP('#categoriesMenu [data-category-id="-1"] [slot="headline"]')[0]?.textContent,
        controls: ["#groupTabs", "#searchInput", "#mainListMenu", ".up-vote-icon", ".down-vote-icon",
          "#postName", ".collection-name", "yp-post-card-add"].every(inside),
        noOverlap: separate(".up-vote-icon", ".up-text") && separate(".down-vote-icon", ".down-text"),
        headingSize: parseFloat(getComputedStyle(window.findYP("#postName")[0]).fontSize),
        hiddenCoverRequests: performance.getEntriesByType("resource").filter(entry => entry.name.includes("imgur")).length,
        dark: window.appGlobals.theme.themeDarkMode,
        contrast: window.appGlobals.theme.themeHighContrast,
      };
    });
    assert.equal(metrics.locale, locale);
    assert.ok(metrics.controls && metrics.noOverlap && titleVisible, JSON.stringify(metrics));
    if (name === "enlarged") assert.ok(metrics.headingSize >= 40);
    assert.equal(metrics.hiddenCoverRequests, 0);
    if (locale !== "en") {
      assert.ok(metrics.category && metrics.category !== "Filter ideas by category");
      assert.ok(metrics.categoryExpected?.includes("(3)"));
      assert.equal(metrics.categoryText, metrics.categoryExpected);
    }
    if (name === "rtl") assert.equal(metrics.direction, "rtl");
    if (name === "dark") assert.equal(metrics.dark, true);
    if (name === "contrast") assert.equal(metrics.contrast, true);
    await click(page, "#compactView");
    await page.waitForFunction(() => window.findYP("yp-posts-list.compact").length > 0);
    if (name === "enlarged") {
      await scrollToSearch(page);
    }
    await checkScreen(page, "compact-" + name);
    assert.equal(await page.evaluate(() => window.findYP("#participation")[0].checkVisibility()), false);
  });
}

for (const [name, width] of [["media", 390], ["media-wide", 1280], ["grid", 1280]] as const) {
  test(name + " renders cover images and navigates once when selected", async t => {
    const site = await fixture(t, width, width === 390 ? 844 : 980);
    const { page, state } = site;
    state.group.configuration.hidePostCover = false;
    if (name === "grid") state.group.configuration.itemViewMode = "grid";
    const image = { formats: JSON.stringify(["/images/manifest_yp/icon-512x512.png"]) };
    for (const post of state.posts) Object.assign(post, { PostHeaderImages: [image], cover_media_type: "image" });
    await site.go("/group/1", ".up-vote-icon");
    await page.waitForFunction(() => window.findYP<HTMLImageElement>("yp-post-cover-media")
      .some(cover => window.findYP<HTMLImageElement>("img", cover.shadowRoot!).some(img => img.naturalWidth > 0)));
    await checkScreen(page, name);
    if (name === "media") {
      await click(page, "#compactView");
      await checkScreen(page, "compact-media");
    }
    const layout = await page.evaluate(() => {
      const [first, second] = window.findYP("#mainArea").map(node => node.getBoundingClientRect());
      const media = window.findYP("yp-post-cover-media")[0].getBoundingClientRect();
      return { sameRow: Math.abs(first.y - second.y) < 2, x: media.left + 24, y: media.top + 24,
        mediaWidth: media.width, mediaHeight: media.height, history: history.length };
    });
    assert.equal(layout.sameRow, name === "grid");
    assert.ok(layout.mediaWidth > 160 && layout.mediaHeight > 100);
    await page.mouse.click(layout.x, layout.y);
    await waitFor(page, "yp-post-header");
    assert.equal(await page.evaluate(() => history.length), layout.history + 1);
    await page.waitForFunction(() => {
      const header = window.findYP("#postCard")[0];
      return header && window.findYP<HTMLImageElement>("img", header.shadowRoot!)
        .some(img => img.naturalWidth > 0 && img.checkVisibility());
    });
    assert.ok(new URL(page.url()).pathname.startsWith("/post/41"));
  });
}

test("virtualized pagination keeps every idea and reaches the final page by scrolling", async t => {
  const site = await fixture(t);
  const { page, state } = site;
  const first = state.posts[0];
  state.posts.length = 0;
  state.pageSize = 20;
  for (let id = 1; id <= 67; id++) {
    state.posts.push({ ...first, name: "Neighborhood idea " + id, id });
  }
  state.group.counter_posts = state.posts.length;
  await site.go("/group/1", "#postCard1");
  const list = async () => page.evaluate(() => window.findYP<YpPostsList>("yp-posts-list")[0].posts?.length);
  assert.equal(await list(), 20);
  for (const count of [40, 60, 67]) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForFunction(n => window.findYP<YpPostsList>("yp-posts-list")[0].posts?.length === n, {}, count);
    await settle(page);
  }
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await waitFor(page, "#postCard67");
  const ids = await page.evaluate(() => window.findYP<YpPostsList>("yp-posts-list")[0].posts!.map(post => post.id));
  assert.deepEqual(ids, state.posts.map(post => post.id));
  assert.deepEqual(state.requests.filter(r => r.url.startsWith("/api/groups/1/posts/"))
    .map(r => new URL(r.url, site.origin).searchParams.get("offset")), ["0", "20", "40", "60"]);
  const count = await page.evaluate(() => window.findYP("yp-post-list-item").length);
  assert.ok(count < ids.length && count > 0);
});

test("shows locations on demand without requesting an external map when the tenant has no key", async t => {
  const site = await fixture(t);
  const { page } = site;
  await site.go("/group/1", ".up-vote-icon");
  assert.equal(await page.evaluate(() => !!customElements.get("lit-google-map")), false);
  await page.evaluate(() => window.findYP("md-secondary-tab", window.findYP("#groupTabs")[0]).at(-1)!.click());
  await waitFor(page, "yp-post-map");
  await waitFor(page, ".places a");
  const location = await page.evaluate(() => ({
    href: window.findYP<HTMLAnchorElement>(".places a")[0]?.pathname,
    coordinates: window.findYP(".places bdi")[0]?.textContent,
    loadedMap: !!customElements.get("lit-google-map"),
  }));
  assert.deepEqual(location, { href: "/post/41", coordinates: "64.15, -21.94", loadedMap: false });
});
test("the offline review compares the current build and opens full-size screenshots", async t => {
  const file = writeReview(captured, firstVote, compactVote);
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(pathToFileURL(file).href);
  const valid = await page.evaluate(async () => {
    await Promise.all(Array.from(document.images).filter(image => image.hasAttribute("src")).map(image => image.decode()));
    return document.querySelectorAll("[data-screen]").length;
  });
  assert.equal(valid, captured.size);
  await page.click('button[data-pair="rtl"]');
  assert.equal(await page.$eval("[data-pair=rtl]", el => el.getAttribute("aria-pressed")), "true");
  await page.click("#rtl button");
  assert.equal(await page.$eval("dialog", el => el.open), true);
  await page.keyboard.press("Escape");
  await page.waitForSelector("dialog:not([open])");
  await page.setViewport({ width: 320, height: 760 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  t.diagnostic("Review " + file);
});
