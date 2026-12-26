import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import type { MdCheckbox } from "@material/web/checkbox/checkbox.js";
import type { MdDialog } from "@material/web/dialog/dialog.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { YpCampaignManager } from "../../src/analytics-and-promotion/yp-promotion/yp-campaign-manager.js";
import type { YpNewCampaign } from "../../src/analytics-and-promotion/yp-promotion/yp-new-campaign.js";
import type { YpCampaign } from "../../src/analytics-and-promotion/yp-promotion/yp-campaign.js";
import "../../src/analytics-and-promotion/yp-promotion/yp-campaign-manager.js";

const realFetch = window.fetch;
const collection = { id: 5, name: "Schools & parks", configuration: {} } as YpCollectionData;

beforeEach(() => {
  window.appGlobals = {
    locale: "en", theme: {}, i18nTranslation: { t: (key: string) => key },
    activity() {},
  } as unknown as typeof window.appGlobals;
});

afterEach(() => {
  fixtureCleanup();
  window.fetch = realFetch;
});

async function manager() {
  const el = await fixture<YpCampaignManager>(html`
    <yp-campaign-manager collectionType="group" .collectionId=${5} .collection=${collection}></yp-campaign-manager>
  `);
  const editor = el.shadowRoot!.querySelector<YpNewCampaign>("yp-new-campaign")!;
  await editor.updateComplete;
  const root = editor.shadowRoot!;
  const dialog = root.querySelector<MdDialog>("#newCampaignDialog")!;
  const field = (selector: string, value: string) => {
    const field = root.querySelector<MdOutlinedTextField>(selector)!;
    field.value = value;
    field.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste" }));
  };
  return { el, editor, root, dialog, field };
}

it("registers campaign controls directly, saves pasted text and retains a failed draft", async () => {
  const campaigns: YpCampaignData[] = [];
  let creates = 0;
  window.fetch = async (url, options) => {
    if (String(url).endsWith("/get_campaigns")) return Response.json(campaigns);
    if (String(url).endsWith("/create_campaign")) {
      if (++creates === 1) return new Response(null, { status: 503 });
      const created = { id: 17, ...JSON.parse(String(options?.body)) };
      campaigns.push(created);
      return Response.json(created);
    }
    if (String(url).endsWith("/17/update_campaign")) {
      Object.assign(campaigns[0], JSON.parse(String(options?.body)));
      return Response.json(campaigns[0]);
    }
    return new Response(null, { status: 404 });
  };
  const { el, editor, dialog, root, field } = await manager();
  el.newCampaign();
  await waitUntil(() => dialog.open);
  const save = dialog.querySelector<HTMLElement>(".okButton")!;
  expect(save.matches(":defined")).to.be.true;
  expect(save.textContent!.trim()).to.equal("save");
  expect(dialog.querySelector("[slot=headline]")!.textContent).to.contain("newTrackingPromotion");
  field("#campaignName", "R&D #1 + 25%");
  field("#campaignDescription", "Vote for safer crossings.");
  await editor.updateComplete;
  expect(editor.previewEnabled).to.be.false;
  const medium = root.querySelector<MdCheckbox>("md-checkbox")!;
  medium.checked = true;
  medium.dispatchEvent(new Event("change"));
  await editor.updateComplete;
  expect(editor.previewEnabled).to.be.true;
  save.click();
  save.click();
  await waitUntil(() => editor.saveFailed && !editor.saving);
  expect(creates).to.equal(1);
  expect(dialog.open).to.be.true;
  expect(editor.campaignName).to.equal("R&D #1 + 25%");
  save.click();
  await waitUntil(() => !editor.saving && !!el.campaigns?.length);
  expect(creates).to.equal(2);
  const channel = campaigns[0].configuration.mediums[0];
  const url = new URL(channel.finaUrl!);
  expect(url.pathname).to.equal("/group/5");
  expect(Object.fromEntries(url.searchParams)).to.eql({
    utm_source: collection.name, utm_medium: "facebook", utm_campaign: "R&D #1 + 25%", utm_content: "17",
  });
  expect(editor.getMediums()).to.eql([]);
  expect(editor.campaignName).to.be.undefined;
});

it("lets people cancel or confirm discarding unfinished input", async () => {
  window.fetch = async () => Response.json([]);
  const { el, editor, dialog, root, field } = await manager();
  el.newCampaign();
  await waitUntil(() => dialog.open);
  field("#campaignName", "Unfinished");
  editor.cancel();
  const confirmation = root.querySelector<MdDialog>("#confirmationDialog")!;
  await waitUntil(() => confirmation.open);
  confirmation.querySelector<HTMLElement>("md-text-button")!.click();
  await waitUntil(() => !confirmation.open);
  expect(editor.campaignName).to.equal("Unfinished");
  editor.cancel();
  await waitUntil(() => confirmation.open);
  confirmation.querySelector<HTMLElement>(".okButton")!.click();
  await waitUntil(() => !confirmation.open && !dialog.open);
  expect(editor.campaignName).to.be.undefined;
});

it("does not claim clipboard success or enable activation if copying fails", async () => {
  const medium = { utm_medium: "email", active: false, finaUrl: "https://example.test/?utm_content=17" };
  const campaign = { id: 17, configuration: { promotionText: "Vote", utm_campaign: "Crossing", mediums: [medium] } };
  const card = await fixture<YpCampaign>(html`<yp-campaign .campaign=${campaign}></yp-campaign>`);
  const initial = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  try {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true, value: { writeText: async () => { throw new Error("Not allowed"); } },
    });
    await card.activate(medium);
    await card.copyCurrentLink(medium);
    await card.updateComplete;
    expect(card.haveCopied).to.be.false;
    expect(card.shadowRoot!.querySelector("[role=alert]")!.textContent).to.equal("clipboardFailed");
    expect(card.shadowRoot!.querySelector<MdCheckbox>("md-checkbox")!.disabled).to.be.true;
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { copied.push(text); },
    } });
    await card.copyCurrentLink(medium);
    expect(copied).to.eql([medium.finaUrl]);
    expect(card.haveCopied).to.be.true;
  } finally {
    if (initial) Object.defineProperty(navigator, "clipboard", initial);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
