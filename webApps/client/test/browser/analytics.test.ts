import { expect, fixture, html } from "@open-wc/testing";
import { AnalyticsTimer } from "../../src/analytics-and-promotion/pl-components/analytics-timer.js";
import { analyticsHref } from "../../src/analytics-and-promotion/pl-components/pl-link.js";
import { parseQuery } from "../../src/analytics-and-promotion/pl-components/query.js";
import { barWidth } from "../../src/analytics-and-promotion/pl-components/stats/pl-bar.js";
import "../../src/analytics-and-promotion/pl-components/pl-query-button.js";
import "../../src/analytics-and-promotion/pl-components/pl-query-link.js";

describe("Analytics controls", () => {
  const initial = location.href;
  afterEach(() => history.replaceState(null, "", initial));

  it("scales bars against the largest count and handles empty reports", () => {
    const rows = [{ visitors: 5 }, { visitors: 20 }, { visitors: 10 }];
    expect(barWidth(5, rows)).to.equal(25);
    expect(barWidth(20, rows)).to.equal(100);
    expect(barWidth(10, rows, "conversions")).to.equal(0);
    expect(barWidth(0, [{ visitors: 0 }])).to.equal(0);
    expect(barWidth(15, [])).to.equal(0);
    expect(barWidth(Number.NaN, rows)).to.equal(0);
  });

  it("advances a date exactly once and preserves other filters", async () => {
    history.replaceState(null, "", "?source=direct&date=2026-12-01");
    const before = history.length;
    const query = { period: "day" };
    const control = await fixture(html`<pl-query-button .query=${query}
      .to=${{ date: "2026-12-02" }} aria-label="Next period"></pl-query-button>`);
    const button = control.shadowRoot!.querySelector("button")!;
    expect(button.getAttribute("aria-label")).to.equal("Next period");
    button.click();
    expect(location.search).to.equal("?source=direct&date=2026-12-02");
    expect(history.length).to.equal(before + 1);
    button.click();
    expect(history.length).to.equal(before + 1);
  });

  it("retains regular link semantics and rejects cross-origin targets", async () => {
    const query = { period: "7d" };
    history.replaceState(null, "", "?period=7d&from=2026-01-02");
    const control = await fixture(html`<pl-query-link .query=${query}
      .to=${{ period: "30d", from: false }}>Last 30 days</pl-query-link>`);
    const link = control.shadowRoot!.querySelector("a")!;
    expect(link.search).to.equal("?period=30d");
    link.click();
    expect(location.search).to.equal("?period=30d");
    expect(analyticsHref({ search: "?country=IS" })).to.equal(location.origin + location.pathname + "?country=IS");
    expect(analyticsHref("https://outside.example/test")).to.equal(undefined);
    expect(analyticsHref("javascript:void(0)")).to.equal(undefined);
    const selection = parseQuery("?period=realtime&props=invalid", { domain: "example", offset: 0 } as PlausibleSiteData);
    expect(selection.filters.props).to.equal(null);
  });

  it("removes a poller on disconnect and never subscribes twice", () => {
    const timer = new AnalyticsTimer();
    const connection = new AbortController();
    let ticks = 0;
    const tick = () => { ticks++; };
    try {
      timer.onTick(tick, connection.signal);
      timer.onTick(tick, connection.signal);
      timer.dispatchTick();
      expect(ticks).to.equal(1);
      connection.abort();
      timer.dispatchTick();
      expect(ticks).to.equal(1);
    } finally {
      timer.stop();
    }
  });
});
