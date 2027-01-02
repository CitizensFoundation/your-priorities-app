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
  expect(campaigns[0].configuration.mediums).to.eql([{ utm_medium: "facebook", active: false }]);
  const channel = el.campaigns![0].configuration.mediums[0];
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
  const image = "/images/manifest_yp/icon-48x48.png";
  selected.request.finish(image);
  await waitUntil(() => !save.disabled);
  let finishSave!: (response: Response) => void;
  window.fetch = () => new Promise(resolve => { finishSave = resolve; });
  editor.save();
  expect(submitted.map(data => data.shareImageUrl)).to.eql([image]);
  await editor.updateComplete;
  expect(selected.upload.inert).to.equal(true);
  finishSave(new Response(null, { status: 503 }));
  await waitUntil(() => !editor.saving && !selected.upload.inert);
  expect(editor.uploadedImageUrl).to.equal(image);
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
    const image = "/images/manifest_yp/icon-72x72.png";
    next.request.finish(image);
    await waitUntil(() => editor.uploadedImageUrl === image);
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

const promotion = { id: 17, configuration: { utm_campaign: "Crossing", promotionText: "Vote", mediums: [] } };

function activationCampaign(active = false) {
  return { id: 17, configuration: { ...promotion.configuration, utm_source: "School",
    mediums: [{ utm_medium: "email", active }, { utm_medium: "print", active: false }],
  } };
}

function activateEmail(card: YpCampaign) {
  card.mediumToActivate = card.campaign.configuration.mediums[0];
  card.confirmedActive = card.haveCopied = true;
  card.reallyActivate();
}

it("derives links without overwriting a channel activated in another tab during creation", async () => {
  const rows: YpCampaignData[] = [];
  const writes: string[] = [];
  window.fetch = async (url, init) => {
    if (String(url).endsWith("/get_campaigns")) return Response.json(rows);
    writes.push(init!.method!);
    const campaign: YpCampaignData = { id: 17, ...JSON.parse(String(init?.body)) };
    rows[0] = campaign;
    const response = Response.json(campaign);
    // The other tab sees the saved row before this tab receives its POST response.
    if (init?.method === "POST") campaign.configuration.mediums[0].active = true;
    return response;
  };
  const { el } = await manager();
  await el.createCampaign(new CustomEvent("save", { detail: {
    name: "Crossing", promotionText: "Vote", mediums: ["email", "print"],
  } }));
  expect(writes).to.eql(["POST"]);
  expect(rows[0].configuration.mediums.map(m => m.active)).to.eql([true, false]);
  expect(el.campaigns![0].configuration.mediums.map(m => m.active)).to.eql([true, false]);
  for (const medium of el.campaigns![0].configuration.mediums) {
    const link = new URL(medium.finaUrl!);
    expect(link.searchParams.get("utm_content")).to.equal("17");
    expect(link.searchParams.get("utm_medium")).to.equal(medium.utm_medium);
  }
});

it("keeps an activation pending through a deletion refresh and carries it into the next change", async () => {
  const other = { ...activationCampaign(), id: 18 };
  let rows = [other, activationCampaign()];
  const writes: YpCampaignConfigurationData[] = [];
  let finish!: (response: Response) => void;
  window.fetch = async (url, init) => {
    if (String(url).endsWith("/get_campaigns")) return Response.json(rows);
    if (init?.method === "DELETE") {
      rows = [activationCampaign()];
      return new Response("OK");
    }
    const { configuration } = JSON.parse(String(init?.body));
    writes.push(configuration);
    if (writes.length === 1) return new Promise(resolve => { finish = resolve; });
    return Response.json({ id: 17, configuration });
  };
  const { el } = await manager();
  const card = () => Array.from(el.shadowRoot!.querySelectorAll<YpCampaign>("yp-campaign"))
    .find(item => item.campaign.id === 17)!;
  await waitUntil(() => !!card());
  const original = card().campaign;
  activateEmail(card());
  await waitUntil(() => writes.length === 1 && card().inert);
  el.deleteCampaign(new CustomEvent("deleteCampaign", { detail: 18 }));
  await el.reallyDeleteCampaign();
  await el.updateComplete;
  expect(el.campaigns?.map(row => row.id)).to.eql([17]);
  expect(card().campaign).not.to.equal(original);
  expect(card().inert).to.equal(true);
  expect(card().getAttribute("aria-busy")).to.equal("true");
  activateEmail(card());
  expect(writes.length).to.equal(1);

  finish(Response.json(activationCampaign(true)));
  await waitUntil(() => !card().inert && card().configuration.mediums[0].active);
  expect(card().configuration.mediums[0].finaUrl).to.include("utm_content=17");
  card().mediumToActivate = card().configuration.mediums[1];
  card().confirmedActive = card().haveCopied = true;
  card().reallyActivate();
  await waitUntil(() => !card().inert && writes.length === 2);
  expect(writes[1].mediums.map(medium => medium.active)).to.eql([true, true]);
});

it("keeps confirmed activations when an older list arrives late and accepts subsequent fresh lists", async () => {
  window.fetch = async () => Response.json([activationCampaign()]);
  const { el } = await manager();
  const card = () => el.$$("yp-campaign") as YpCampaign;
  await waitUntil(() => !!card());
  let finish!: (response: Response) => void;
  window.fetch = async (_, init) => {
    if (init?.method === "PUT") return Response.json(activationCampaign(true));
    return new Promise(resolve => { finish = resolve; });
  };
  const stale = el.getCampaigns();
  activateEmail(card());
  await waitUntil(() => card().configuration.mediums[0].active && !card().inert);
  finish(Response.json([activationCampaign(), { ...activationCampaign(), id: 18 }]));
  await stale;
  await el.updateComplete;
  expect(el.campaigns?.map(row => row.id)).to.eql([17, 18]);
  expect(card().configuration.mediums[0].active).to.equal(true);
  window.fetch = async () => Response.json([activationCampaign()]);
  await el.getCampaigns();
  await el.updateComplete;
  expect(card().configuration.mediums[0].active).to.equal(false);
});

it("only marks a campaign active on confirmation and keeps failed activations retryable", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, "onLine");
  const online = (value: boolean) => Object.defineProperty(navigator, "onLine", { configurable: true, value });
  const attempts: YpCampaignConfigurationData[] = [];
  let confirm!: (response: Response) => void;
  window.fetch = async (url, init) => {
    if (String(url).endsWith("/get_campaigns")) return Response.json([activationCampaign()]);
    expect(url).to.equal("/api/groups/5/17/update_campaign");
    expect(init?.method).to.equal("PUT");
    attempts.push(JSON.parse(String(init?.body)).configuration);
    if (attempts.length === 1) throw new TypeError("Connection lost");
    if (attempts.length === 2) return Response.json({ id: 17, isError: true });
    return new Promise(resolve => { confirm = resolve; });
  };
  try {
    const { el } = await manager();
    const alert = () => el.shadowRoot!.querySelector('[role="alert"]');
    const card = () => el.$$("yp-campaign") as YpCampaign;
    await waitUntil(() => !!card());
    for (const connected of [false, true, true]) {
      online(connected);
      activateEmail(card());
      await el.updateComplete;
      await waitUntil(() => !!alert());
      expect(card().configuration.mediums[0].active).to.equal(false);
      expect(card().inert).to.equal(false);
    }
    activateEmail(card());
    await waitUntil(() => attempts.length === 3 && card().inert);
    expect(card().configuration.mediums[0].active).to.equal(false);
    expect(attempts.every(c => c.mediums[0].active && !c.mediums[1].active)).to.equal(true);
    confirm(Response.json(activationCampaign(true)));
    await waitUntil(() => card().configuration.mediums[0].active && !card().inert);
    expect(alert()).to.be.null;
    expect(card().configuration.mediums[1].active).to.equal(false);
  } finally {
    if (descriptor) Object.defineProperty(navigator, "onLine", descriptor);
    else Reflect.deleteProperty(navigator, "onLine");
  }
});

it("reconciles a lost campaign activation reply and ignores rejections after a collection switch", async () => {
  let active = false;
  window.fetch = async () => Response.json([activationCampaign(active)]);
  const { el } = await manager();
  const card = () => el.$$("yp-campaign") as YpCampaign;
  await waitUntil(() => !!card());
  el.campaignApi.updateCampaign = async () => { active = true; throw new Error("Lost confirmation"); };
  activateEmail(card());
  await waitUntil(() => card().configuration.mediums[0].active && !card().inert);
  expect(el.shadowRoot!.querySelector('[role="alert"]')).to.be.null;
  active = false;
  await el.getCampaigns();
  await el.updateComplete;
  let reject!: (error: Error) => void;
  el.campaignApi.updateCampaign = () => new Promise((_, fail) => { reject = fail; });
  activateEmail(card());
  el.collectionId = 6;
  el.collection = { ...collection, id: 6 };
  await waitUntil(() => card()?.collectionId === 6);
  reject(new Error("Old collection"));
  await new Promise(resolve => requestAnimationFrame(resolve));
  expect(card().configuration.mediums[0].active).to.equal(false);
  expect(card().inert).to.equal(false);
  expect(el.shadowRoot!.querySelector('[role="alert"]')).to.be.null;
});

it("keeps the campaign and offers a retry for offline, rejected and unsuccessful deletions", async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "onLine");
  const online = (value: boolean) => Object.defineProperty(navigator, "onLine", { configurable: true, value });
  let attempts = 0;
  let rows = [promotion];
  window.fetch = async (url, init) => {
    if (String(url).endsWith("/get_campaigns")) return Response.json(rows);
    expect(init?.method).to.equal("DELETE");
    expect(url).to.equal("/api/groups/5/17/delete_campaign");
    if (++attempts === 1) throw new TypeError("No connection");
    if (attempts === 2) return new Response(null, { status: 503 });
    rows = [];
    return new Response("OK");
  };
  try {
    const { el } = await manager();
    await waitUntil(() => !!el.campaigns?.length);
    const dialog = el.$$("#deleteConfirmationDialog") as MdDialog;
    el.deleteCampaign(new CustomEvent("deleteCampaign", { detail: 17 }));
    await waitUntil(() => dialog.open);
    const button = dialog.querySelector<HTMLButtonElement>(".okButton")!;
    for (const connected of [false, true, true]) {
      online(connected);
      await el.reallyDeleteCampaign();
      await el.updateComplete;
      expect(dialog.open).to.equal(true);
      expect(el.campaignToDelete).to.equal(17);
      expect(el.campaigns?.map(row => row.id)).to.eql([17]);
      expect(dialog.querySelector('[role="alert"]')?.textContent).to.include(connected ? "generalError" : "youAreOfflineCantSend");
      expect(button.disabled).to.equal(false);
      expect(button.textContent?.trim()).to.equal("retryAction");
    }
    button.click();
    button.click();
    await waitUntil(() => !dialog.open && !el.campaigns?.length);
    expect(attempts).to.equal(3);
    expect(el.campaignToDelete).to.equal(undefined);
    expect(el.shadowRoot!.querySelector('[role="alert"]')).to.equal(null);
  } finally {
    if (original) Object.defineProperty(navigator, "onLine", original);
    else Reflect.deleteProperty(navigator, "onLine");
  }
});

it("reconciles a missing delete response and ignores failures from a previous collection", async () => {
  let rows = [promotion];
  window.fetch = async () => Response.json(rows);
  const { el } = await manager();
  await waitUntil(() => !!el.campaigns?.length);
  const open = () => el.deleteCampaign(new CustomEvent("deleteCampaign", { detail: 17 }));
  const dialog = el.$$("#deleteConfirmationDialog") as MdDialog;
  open();
  await waitUntil(() => dialog.open);
  el.campaignApi.deleteCampaign = async () => { rows = []; throw new Error("Response lost"); };
  await el.reallyDeleteCampaign();
  await waitUntil(() => !dialog.open);
  expect(el.campaigns).to.eql([]);
  expect(el.shadowRoot!.querySelector('[role="alert"]')).to.equal(null);

  rows = [promotion];
  await el.getCampaigns();
  open();
  let reject!: (error: Error) => void;
  el.campaignApi.deleteCampaign = () => new Promise((_, fail) => { reject = fail; });
  const earlier = el.reallyDeleteCampaign();
  el.collectionId = 6;
  el.collection = { ...collection, id: 6 };
  await el.updateComplete;
  await waitUntil(() => !!el.campaigns?.length);
  open();
  reject(new Error("Previous collection"));
  await earlier;
  await el.updateComplete;
  expect(el.campaignToDelete).to.equal(17);
  expect(el.shadowRoot!.querySelector('[role="alert"]')).to.equal(null);
  expect(dialog.querySelector<HTMLButtonElement>(".okButton")!.disabled).to.equal(false);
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
