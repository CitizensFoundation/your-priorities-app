import { expect, fixture, html } from "@open-wc/testing";
import { applyThemeWithContrast } from "../../src/common/YpMaterialThemeHelper.js";

describe("Material theme changes", () => {
  it("keeps the latest synchronous colors per root before notifying components", async () => {
    const host = await fixture<HTMLDivElement>(html`<div></div>`);
    const other = await fixture<HTMLDivElement>(html`<div></div>`);
    const root = host.attachShadow({ mode: "open" });
    const second = other.attachShadow({ mode: "open" });
    const read = (element: Element) => getComputedStyle(element).getPropertyValue("--md-sys-color-primary").trim();
    const values: string[] = [];
    const changed = () => values.push(read(host));
    document.addEventListener("yp-theme-applied", changed);
    try {
      applyThemeWithContrast(root, { primary: "#111111" });
      applyThemeWithContrast(root, { primary: "#222222" });
      applyThemeWithContrast(second, { primary: "#333333" });
      expect(read(other)).to.equal("#333333");
      expect(values).to.deep.equal(["#111111", "#222222", "#222222"]);
      expect(root.adoptedStyleSheets).to.have.length(1);
    } finally {
      document.removeEventListener("yp-theme-applied", changed);
    }
  });
});
