import { html, fixture, expect } from "@open-wc/testing";
import type { YpMagicText } from "../yp-magic-text.js";
import "../yp-magic-text.js";
import { YpTestHelpers } from "../../common/test/setup-app.js";

describe("YpMagicText", () => {
  let element: YpMagicText;
  let api: typeof window.serverApi.getTranslation;
  let requests: { url: string; signal?: AbortSignal; resolve: (data: unknown) => void }[];

  before(async () => {
    YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
    api = window.serverApi.getTranslation;
  });

  beforeEach(async () => {
    requests = [];
    // A remote response can finish after cancellation. Deliberately ignore the
    // signal here so we test both cancellation and the final identity check.
    window.serverApi.getTranslation = (url, signal) =>
      new Promise(resolve => requests.push({ url, signal, resolve }));
    element = await fixture(html`<yp-magic-text content="Original"></yp-magic-text>`);
  });

  afterEach(() => {
    window.serverApi.getTranslation = api;
  });

  async function translate(id: number) {
    element.contentId = id;
    element.textType = "postName";
    element.contentLanguage = "is";
    element.textOnly = true;
    element.autoTranslate = true;
    await element.updateComplete;
  }

  async function reply(index: number, content: string) {
    requests[index].resolve({ content });
    await Promise.resolve();
    await element.updateComplete;
  }

  it("passes the a11y audit", async () => {
    await expect(element).shadowDom.to.be.accessible();
  });

  it("keeps the latest language and caches a response only with the original text", async () => {
    await translate(52);
    expect(element.isFetchingTranslation).to.equal(true);
    element.language = "es";
    await element.updateComplete;
    expect(requests[0].signal?.aborted).to.equal(true);
    expect(requests[1].url).to.contain("targetLanguage=es");
    await reply(1, "Texto nuevo");
    await reply(0, "Late English");
    expect(element.translatedContent).to.equal("Texto nuevo");
    element.autoTranslate = false;
    await element.updateComplete;
    expect(element.translatedContent).to.equal("Original");
    element.autoTranslate = true;
    await element.updateComplete;
    expect(requests.length).to.equal(2);
    expect(element.translatedContent).to.equal("Texto nuevo");
    element.content = "Edited";
    await element.updateComplete;
    expect(element.translatedContent).to.equal("Edited");
    expect(requests.length).to.equal(3);
    await reply(2, "Edición");
    expect(element.translatedContent).to.equal("Edición");
    expect(element.isFetchingTranslation).to.equal(false);
  });

  it("distinguishes index zero and items with identical titles when a row is reused", async () => {
    await translate(53);
    element.contentId = 54;
    await element.updateComplete;
    await reply(0, "Wrong idea");
    expect(element.isFetchingTranslation).to.equal(true);
    const previous = element.indexKey;
    element.extraId = 0;
    await element.updateComplete;
    expect(element.indexKey).not.to.equal(previous);
    element.textType = "customRatingName";
    await element.updateComplete;
    expect(requests[requests.length - 1]?.url).to.contain("/ratings/54/0/translatedText");
    await reply(3, "Benefit");
    await reply(1, "Previous title");
    expect(element.translatedContent).to.equal("Benefit");
  });

  it("keeps plain translations and suffixes as text, including on a failed or cancelled request", async () => {
    element.postfixText = "<b>Count</b>";
    await translate(55);
    await reply(0, "<b>Title</b>");
    expect(element.shadowRoot?.querySelector("b")).to.equal(null);
    expect(element.shadowRoot?.textContent).to.contain("<b>Title</b><b>Count</b>");
    element.contentId = 56;
    await element.updateComplete;
    await reply(1, "");
    expect(element.translatedContent).to.equal("Original");
    expect(element.isFetchingTranslation).to.equal(false);
    element.contentId = 57;
    await element.updateComplete;
    element.disableTranslation = true;
    await element.updateComplete;
    await reply(2, "Obsolete");
    expect(element.translatedContent).to.equal("Original");
    expect(element.isFetchingTranslation).to.equal(false);
    element.disableTranslation = false;
    await element.updateComplete;
    element.remove();
    expect(requests[requests.length - 1]?.signal?.aborted).to.equal(true);
    await reply(3, "Detached");
    expect(element.translatedContent).to.equal("Original");
  });

  it("formats literal questions and links, keeping document controls out of rich content", async () => {
    element.content = "Why [now]?\nRead https://example.org/<form><input></form>";
    element.structuredQuestionsConfig = "Why [now]?,text";
    element.simpleFormat = true;
    element.skipSanitize = true;
    await element.updateComplete;
    const root = element.shadowRoot!;
    expect(root.querySelector("b")?.textContent).to.equal("Why [now]?");
    expect(root.querySelector("a")?.getAttribute("rel")).to.equal("noopener noreferrer");
    expect(root.querySelector("br")).to.exist;
    expect(root.querySelector("form, input")).to.equal(null);
    element.unsafeHtml = true;
    element.content = "<p>Welcome <strong>back</strong></p><style>body{display:none}</style>";
    await element.updateComplete;
    expect(root.querySelector("strong")?.textContent).to.equal("back");
    expect(root.querySelector("style")).to.equal(null);
  });
});
