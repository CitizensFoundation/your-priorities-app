import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import { YpTestHelpers } from "../../src/common/test/setup-app.js";
import { YpOffline } from "../../src/yp-app/YpOffline.js";
import type { YpFileUpload } from "../../src/yp-file-upload/yp-file-upload.js";
import type { YpPostPoints } from "../../src/yp-post/yp-post-points.js";
import "../../src/yp-post/yp-post-points.js";

let original: typeof window.fetch;
let offline: YpOffline;
let previousKeys: Set<string>;
const online = (value: boolean) => Object.defineProperty(navigator, "onLine", { configurable: true, value });

before(async () => {
  YpTestHelpers.getFetchMock();
  await YpTestHelpers.setupApp();
  original = window.fetch;
  offline = window.appGlobals.offline ??= new YpOffline();
  window.appGlobals.activity = () => {};
  window.appGlobals.showSpeechToTextInfoIfNeeded = () => {};
  Object.assign(window.appUser, {
    user: YpTestHelpers.getUser(), loggedIn: () => true, getBrowserFingerprintData: async () => ({}),
  });
});

beforeEach(() => {
  online(true);
  previousKeys = new Set(offline.pending().map(item => item.key));
  window.serverApi.getPoints = async () => ({ points: [], count: 0 });
});
afterEach(() => {
  fixtureCleanup();
  window.fetch = original;
  for (const item of offline.pending()) {
    if (!previousKeys.has(item.key)) offline.discard(item);
  }
  Reflect.deleteProperty(navigator, "onLine");
});

async function debate(wide = true, id = 1) {
  const post = { ...YpTestHelpers.getPost(), id, counter_points: 0 };
  Object.assign(post.Group.configuration, { allowPointAudioUploads: true, allowPointVideoUploads: true });
  const el = await fixture<YpPostPoints>(html`<yp-post-points .post=${post}></yp-post-points>`);
  await waitUntil(() => !!el.storedPoints);
  el.wide = wide;
  await el.updateComplete;
  return el;
}

function attach(el: YpPostPoints, type: "Up" | "Down" | "Mobile", kind: "audio" | "video", id: number) {
  const control = el.$$("#" + kind + "FileUpload" + type) as YpFileUpload;
  control.fire("file-upload-starting");
  control.fire("success", { [kind + "Id"]: id });
  return control;
}

describe("independent argument composers", () => {
  for (const side of ["Up", "Down"] as const) {
    it(`keeps the opposite audio and text when saving a text-only ${side} argument offline`, async () => {
      const el = await debate();
      const other = side === "Up" ? "Down" : "Up";
      const submitted = el.$$("#" + side.toLowerCase() + "_point") as HTMLInputElement;
      const draft = el.$$("#" + other.toLowerCase() + "_point") as HTMLInputElement;
      draft.value = "Keep this draft";
      submitted.value = "Shade at the crossing";
      const upload = attach(el, other, "audio", 17);
      let cleared = false;
      upload.clear = () => { cleared = true; };
      expect(el[`uploadedAudio${other}Id`]).to.equal(17);
      online(false);
      await el.addPoint(submitted.value, side === "Up" ? 1 : -1, undefined, undefined);
      expect(offline.pending()).to.have.length(1);
      expect(JSON.parse(offline.pending()[0].body)).not.to.have.property("audioId");
      expect(submitted.value).to.equal("");
      expect(draft.value).to.equal("Keep this draft");
      expect(el[`uploadedAudio${other}Id`]).to.equal(17);
      expect(el[`audioUploadStarted${other}`]).to.equal(true);
      expect(cleared).to.equal(false);
    });
  }

  it("only releases submitted media, including on mobile", async () => {
    const el = await debate();
    attach(el, "Up", "audio", 20);
    const other = attach(el, "Down", "video", 21);
    let cleared = false;
    other.clear = () => { cleared = true; };
    online(false);
    await el.addPoint("", 1, undefined, 20);
    expect(JSON.parse(offline.pending()[0].body).audioId).to.equal(20);
    expect(el.uploadedAudioUpId).to.equal(undefined);
    expect(el.audioUploadStartedUp).to.equal(false);
    expect(el.uploadedVideoDownId).to.equal(21);
    expect(el.videoUploadStartedDown).to.equal(true);
    expect(cleared).to.equal(false);
    el.wide = false;
    await el.updateComplete;
    attach(el, "Mobile", "audio", 22);
    expect(el.uploadedAudioMobileId).to.equal(22);
    await el.addPoint("", -1, undefined, 22);
    expect(el.uploadedAudioMobileId).to.equal(undefined);
    expect(el.uploadedVideoDownId).to.equal(21);
  });

  it("leaves drafts in place when the browser cannot store a pending argument", async () => {
    const el = await debate();
    attach(el, "Up", "video", 34);
    const save = offline.save;
    try {
      offline.save = () => false;
      online(false);
      await el.addPoint("", 1, 34, undefined);
      expect(el.uploadedVideoUpId).to.equal(34);
      expect(el.videoUploadStartedUp).to.equal(true);
      expect(el.addPointDisabled).to.equal(false);
    } finally {
      offline.save = save;
    }
  });
});
