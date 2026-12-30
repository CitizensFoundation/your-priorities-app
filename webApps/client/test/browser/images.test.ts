import { expect, fixture, html, oneEvent, waitUntil } from "@open-wc/testing";
import type { YpImage } from "../../src/common/yp-image.js";
import "../../src/common/yp-image.js";

const logo = "/images/manifest_yp/icon-192x192.png";

describe("Cover image loading", () => {
  it("exposes one named image, applies height independently and keeps the configured crop", async () => {
    const cover = await fixture<YpImage>(html`
      <yp-image src=${logo} width="120" height="80" alt="Northside"
        sizing="cover" position="right bottom"></yp-image>
    `);
    await waitUntil(() => cover.loaded);
    await cover.updateComplete;
    const image = cover.shadowRoot!.querySelector("img")!;
    expect(image.alt).to.equal("Northside");
    expect(cover.shadowRoot!.querySelectorAll('img, [role="img"]')).to.have.length(1);
    expect(getComputedStyle(image).objectFit).to.equal("cover");
    expect(image.getBoundingClientRect().width).to.equal(120);
    expect(image.getBoundingClientRect().height).to.equal(80);
    cover.height = "100px";
    cover.sizing = "contain";
    await cover.updateComplete;
    expect(image.getBoundingClientRect().height).to.equal(100);
    expect(image.getBoundingClientRect().width).to.equal(120);
    expect(getComputedStyle(image).objectFit).to.equal("contain");
    expect(cover.loaded).to.equal(true);
  });

  it("prevents a request, fades after load, and ignores events from a removed image", async () => {
    const cover = await fixture<YpImage>(html`
      <yp-image preventLoad preload fade src=${logo}></yp-image>
    `);
    const placeholder = cover.$$("#placeholder")!;
    const current = () => cover.shadowRoot!.querySelector("img")!;
    expect(current().hasAttribute("src")).to.equal(false);
    expect(placeholder.hidden).to.equal(false);
    const loaded = oneEvent(cover, "loaded");
    cover.preventLoad = false;
    expect((await loaded).detail.imageYp).to.equal(cover);
    const previous = current();
    expect(previous.naturalWidth).to.be.greaterThan(0);
    expect(placeholder.classList.contains("faded-out")).to.equal(true);
    cover.preventLoad = true;
    await cover.updateComplete;
    expect(current().hasAttribute("src")).to.equal(false);
    expect(placeholder.classList.contains("faded-out")).to.equal(false);
    previous.dispatchEvent(new Event("load"));
    previous.dispatchEvent(new Event("error"));
    expect([cover.loading, cover.loaded, cover.error]).to.deep.equal([false, false, false]);
  });

  it("keeps the placeholder on errors and recovers with a new source", async () => {
    const cover = await fixture<YpImage>(html`<yp-image preload src="data:,invalid"></yp-image>`);
    await waitUntil(() => cover.error);
    await cover.updateComplete;
    expect(cover.$$("#placeholder")!.hidden).to.equal(false);
    expect(cover.loading).to.equal(false);
    cover.src = logo;
    await waitUntil(() => cover.loaded);
    await cover.updateComplete;
    expect(cover.error).to.equal(false);
    expect(cover.$$("#placeholder")!.hidden).to.equal(true);
  });
});
