import { expect, fixture, html } from "@open-wc/testing";
import { render } from "lit";
import { formatMarkdown } from "../../src/common/litMarkdown/formatMarkdown.js";
import { resolveMarkdown } from "../../src/common/litMarkdown/litMarkdown.js";
import type { YpBaseElement } from "../../src/common/yp-base-element.js";

describe("survey and chat Markdown", () => {
  it("retains headings, tables, inline emphasis and accessible links without document controls", async () => {
    const source = [
      "# Title", "**Summary** [File](/files/report.pdf) [Mail](mailto:hello@example.org)",
      "| Area | Votes |\n| --- | --- |\n| Downtown | 21 |",
      "<form><input name='field'></form><iframe></iframe><style>p { color: red }</style>",
      '<a href="//example.org" class="action" data-private="a">External</a>',
    ].join("\n\n");
    const host = await fixture<HTMLElement>(html`<article>${resolveMarkdown(source)}</article>`);
    expect(host.querySelector("h1")?.textContent).to.equal("Title");
    expect(host.querySelector("strong")?.textContent).to.equal("Summary");
    expect(host.querySelector("td")?.textContent).to.equal("Downtown");
    expect(host.querySelector(".ypMarkdown style, iframe, input, form, [data-private], .action")).to.equal(null);
    const links = [...host.querySelectorAll("a[href]")];
    expect(links.map(a => a.getAttribute("href"))).to.deep.equal(["/files/report.pdf", "mailto:hello@example.org"]);
    for (const a of links) expect(a.getAttribute("rel")).to.equal("noopener noreferrer");
  });

  it("keeps image and code settings local to each message and never trusts raw HTML", () => {
    const markdown = "![Image](/example.png)\n\n\x60\x60\x60ts\nlet a = 1;\n\x60\x60\x60";
    const withImages = formatMarkdown(markdown, { includeImages: true, includeCodeBlockClassNames: true });
    expect(withImages).to.include('referrerpolicy="no-referrer"');
    expect(withImages).to.include('class="language-ts"');
    const withoutImages = formatMarkdown(markdown);
    expect(withoutImages).not.to.include("<img");
    expect(withoutImages).not.to.include('class="language-ts"');
    const host = document.createElement("article");
    const display = (options = {}) => render(resolveMarkdown(markdown + "\n\n<form></form>", options), host);
    display({ skipSanitization: true, includeImages: true });
    expect(host.querySelector("img")).to.exist;
    expect(host.querySelector("form")).to.equal(null);
    display();
    expect(host.querySelector("img")).to.equal(null);
  });

  it("emits one start and completion for a streamed JSON block and preserves surrounding text", () => {
    const events: [string, unknown][] = [];
    const target = { fire(name: string, value: unknown) { events.push([name, value]); } } as unknown as YpBaseElement;
    const host = document.createElement("article");
    const update = (message: string) => render(resolveMarkdown(message,
      { handleJsonBlocks: true, targetElement: target }), host);
    const partial = "**Intro**\n\n\x60\x60\x60json\n{\"result\":";
    const complete = partial + "1}\n\x60\x60\x60\n\n_End_";
    update(partial);
    update(partial);
    expect(host.querySelector("strong")?.textContent).to.equal("Intro");
    expect(host.querySelector(".ypMarkdown")?.textContent).not.to.include("result");
    update(complete);
    update(complete);
    expect(host.querySelector("em")?.textContent).to.equal("End");
    expect(events.map(([name]) => name)).to.deep.equal(["jsonLoadingStart", "jsonPartialContent", "jsonLoadingEnd"]);
    expect(events.at(-1)?.[1]).to.deep.equal({ jsonContent: '{"result":1}' });
  });
});
