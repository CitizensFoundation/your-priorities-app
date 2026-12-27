import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import type { MdCheckbox } from "@material/web/checkbox/checkbox.js";
import type { MdDialog } from "@material/web/dialog/dialog.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { YpCampaignManager } from "../../src/analytics-and-promotion/yp-promotion/yp-campaign-manager.js";
import type { YpNewCampaign } from "../../src/analytics-and-promotion/yp-promotion/yp-new-campaign.js";
import type { YpFileUploadIcon } from "../../src/yp-file-upload/yp-file-upload-icon.js";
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

// Exercise the uploader's real cancellation path while controlling the order
// in which image transfers finish.
class HeldImage extends XMLHttpRequest {
  aborted = false;
  override open() {}
  override send() {}
  override abort() {
    this.aborted = true;
    this.dispatchEvent(new Event("abort"));
  }
  finish(url: string) {
    Object.defineProperties(this, {
      status: { value: 200 },
      response: { value: JSON.stringify({ formats: JSON.stringify([url]) }) },
    });
    this.dispatchEvent(new Event("load"));
  }
}

function startImage(editor: YpNewCampaign) {
  const upload = editor.$$("yp-file-upload-icon") as YpFileUploadIcon;
  const original = window.XMLHttpRequest;
  window.XMLHttpRequest = HeldImage;
  try {
    const file = new File(["image"], "campaign.png", { type: "image/png" }) as YpUploadFileData;
    upload._fileChange({ target: { files: [file] } });
    return { upload, file, request: file.xhr as HeldImage };
  } finally {
    window.XMLHttpRequest = original;
  }
}

it("blocks campaign creation until the current image settles and submits only the confirmed image", async () => {
  window.fetch = async () => Response.json([]);
  const { el, editor, dialog, root, field } = await manager();
  el.newCampaign();
  await waitUntil(() => dialog.open);
  field("#campaignName", "West gate");
  field("#campaignDescription", "Vote today");
  const medium = root.querySelector<MdCheckbox>("md-checkbox")!;
  medium.checked = true;
  medium.dispatchEvent(new Event("change"));
  const submitted: YpNewCampaignData[] = [];
  editor.addEventListener("save", event => submitted.push((event as CustomEvent).detail));
  const save = dialog.querySelector<HTMLButtonElement>(".okButton")!;
  const initial = startImage(editor);
  await editor.updateComplete;
  expect(save.disabled).to.equal(true);
  editor.save();
  expect(submitted).to.be.empty;
  initial.upload.cancel(initial.file);
  await editor.updateComplete;
  expect(save.disabled).to.equal(false);
  const retry = startImage(editor);
  retry.request.dispatchEvent(new Event("error"));
  await waitUntil(() => retry.file.error && !save.disabled);
  expect(retry.upload.shadowRoot!.textContent).to.include("errorUploading");
  const selected = startImage(editor);
  await editor.updateComplete;
  expect(save.disabled).to.equal(true);
  selected.request.finish("/images/current.png");
  await waitUntil(() => !save.disabled);
  editor.save();
  expect(submitted.map(data => data.shareImageUrl)).to.eql(["/images/current.png"]);
});

for (const switching of [false, true]) {
  it(`cancels a campaign image on ${switching ? "collection change" : "discard"} and ignores its late response`, async () => {
    window.fetch = async () => Response.json([]);
    const { el, editor, dialog } = await manager();
    el.newCampaign();
    await waitUntil(() => dialog.open);
    const old = startImage(editor);
    if (switching) {
      el.collectionId = 6;
      el.collection = { ...collection, id: 6, name: "Next collection" };
      await el.updateComplete;
    } else {
      editor.cancel();
      const confirmation = editor.$$("#confirmationDialog") as MdDialog;
      await waitUntil(() => confirmation.open);
      editor.discard();
    }
    expect(old.request.aborted).to.equal(true);
    expect(old.upload.files).to.be.empty;
    const next = startImage(editor);
    old.request.finish("/images/discarded.png");
    await editor.updateComplete;
    expect(editor.uploadedImageUrl).to.equal(undefined);
    next.request.finish("/images/next.png");
    await waitUntil(() => editor.uploadedImageUrl === "/images/next.png");
    editor.discard();
    expect(next.upload.files).to.be.empty;
    expect(editor.uploadedImageUrl).to.equal(undefined);
  });
}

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
