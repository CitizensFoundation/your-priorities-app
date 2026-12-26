import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { startFixture } from "./fixture.ts";
import type Axe from "axe-core";
import type { YpAppUser } from "../../src/yp-app/YpAppUser.js";
import type { YpAppGlobals } from "../../src/yp-app/YpAppGlobals.js";
import type { YpAppDialogs } from "../../src/yp-dialog-container/yp-app-dialogs.js";

declare global {
  interface Window {
    axe: typeof Axe;
    appUser: YpAppUser;
    appGlobals: YpAppGlobals;
    appDialogs: YpAppDialogs;
    findYP: <T extends Element = HTMLElement>(selector: string, root?: Document | ShadowRoot | Element) => T[];
  }
}

function installQueries() {
  window.findYP = function findYP<T extends Element>(selector: string, root: Document | ShadowRoot | Element = document): T[] {
    const matches: T[] = [...root.querySelectorAll<T>(selector)];
    for (const el of root.querySelectorAll("*")) {
      if (el.shadowRoot) matches.push(...findYP<T>(selector, el.shadowRoot));
    }
    return matches;
  };
}

export const firefox = process.env.YP_TEST_BROWSER === "firefox";
export const output = firefox ? "test-results/production/firefox/screenshots" : "test-results/production/screenshots";
export async function launchBrowser() {
  mkdirSync(output, { recursive: true });
  if (firefox) {
    // The Snap build has a separate /tmp. Keep the temporary profile under
    // the ignored test output so both Firefox and the runner can access it.
    const profile = mkdtempSync(resolve(output, "../profile-"));
    const clean = () => rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    try {
      const browser = await puppeteer.launch({
        browser: "firefox", headless: true,
        executablePath: process.env.FIREFOX_PATH || "/usr/bin/firefox",
        userDataDir: profile, args: ["-no-remote"],
        extraPrefsFirefox: {
          "media.navigator.streams.fake": true,
          "media.navigator.permission.disabled": true,
          "network.captive-portal-service.enabled": false,
          "network.connectivity-service.enabled": false,
        },
      });
      // Firefox can still write profile data after the transport disconnects.
      process.once("exit", clean);
      return browser;
    } catch (error) {
      clean();
      throw error;
    }
  }
  return puppeteer.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" as const }),
    headless: true,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--disable-background-networking"],
  });
}

export async function openFixture(browser: Browser, width = 390, height = 844) {
  const server = await startFixture();
  const context = await browser.createBrowserContext();
  const errors: string[] = [];
  const logs: string[] = [];
  async function newPage() {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.setViewport({ width, height });
    await page.evaluateOnNewDocument(installQueries);
    page.on("pageerror", error => {
      const detail = error instanceof Error ? error.stack || error.message : String(error);
      // Firefox also reports a deliberately failed module fetch as a page
      // error. Only accept the resource the retry test is failing right now.
      if (firefox && /Failed to load|Loading failed for the module/.test(detail) &&
          [...server.state.failAssets].some(path => detail.includes(server.origin + path))) {
        logs.push(detail);
        return;
      }
      errors.push(detail);
    });
    page.on("console", message => {
      if (["warn", "warning", "error"].includes(message.type())) logs.push(message.text());
    });
    await page.setRequestInterception(true);
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.origin === server.origin || ["blob:", "data:", "about:"].includes(url.protocol)) {
        void request.continue();
      } else {
        void request.abort("blockedbyclient");
      }
    });
    return page;
  }
  const page = await newPage();
  return {
    ...server, page, errors, logs, newPage,
    async go(path: string, selector?: string) {
      const response = await page.goto(server.origin + path, { waitUntil: "domcontentloaded" });
      if (response && !response.ok()) throw new Error(`Failed to load ${path} (${response.status()})`);
      if (selector) await page.waitForFunction(css => window.findYP(css).length > 0, {}, selector);
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      });
    },
    async dispose() {
      await context.close();
      server.close();
    },
  };
}

export const captured = new Set<string>();

export async function capture(page: Page, name: string) {
  // Custom elements may still be opening after their "open" attribute
  // appears. Wait for their finite entrance effects, never a looping spinner.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(requestAnimationFrame);
    const active = [document, ...window.findYP("*").map(el => el.shadowRoot)]
      .flatMap(root => root?.getAnimations() ?? [])
      .filter(animation => animation.playState === "running" &&
        Number(animation.effect?.getComputedTiming().endTime) <= 1000);
    if (active.length) {
      await Promise.race([
        Promise.allSettled(active.map(animation => animation.finished)),
        new Promise(resolve => window.setTimeout(resolve, 1200)),
      ]);
    }
    await new Promise(requestAnimationFrame);
  });
  await page.screenshot({ path: `${output}/${name}.png` });
  if (!name.startsWith("failure-")) captured.add(name);
}
