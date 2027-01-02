import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import { YpTestHelpers } from "../../src/common/test/setup-app.js";
import { YpOffline } from "../../src/yp-app/YpOffline.js";
import { YpServerApi } from "../../src/common/YpServerApi.js";
import type { YpFileUpload } from "../../src/yp-file-upload/yp-file-upload.js";
import type { YpPoint } from "../../src/yp-point/yp-point.js";
import type { YpPostActions } from "../../src/yp-post/yp-post-actions.js";
import "../../src/yp-post/yp-post-actions.js";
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
afterEach(async () => {
  fixtureCleanup();
  window.fetch = original;
  for (const item of offline.pending()) {
    if (!previousKeys.has(item.key)) await offline.discard(item);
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
  control.fire("file-upload-complete");
  return control;
}

function mediaHidden(el: YpPostPoints, side: string) {
  return ["audio", "video"].map(kind =>
    el.$$("#" + kind + "FileUpload" + side)!.closest<HTMLElement>(".uploadSection")!.hidden);
}

it("rebuilds a cached desktop debate as a mobile list without fetching the points again", async () => {
  let reads = 0;
  window.serverApi.getPoints = async () => {
    reads++;
    return { points: [newPoint(41, 1), newPoint(42, -1), newPoint(43, 1)], count: 3 };
  };
  const el = await debate(true);
  const parent = el.parentElement!;
  // A desktop snapshot has no combined mobile list.
  el.points = undefined;
  await el.updateComplete;
  const up = el.upPoints!, down = el.downPoints!;
  el.remove();
  parent.appendChild(el);
  el.wide = false;
  await el.updateComplete;
  expect(el.points).to.eql([up[0], down[0], up[1]]);
  expect(el.$$("#listMobile")).to.exist;
  expect(reads).to.equal(1);
});

describe("independent argument composers", () => {
  it("shows the draft only to eligible administrators when debate is disabled", async () => {
    const el = await debate();
    const permissions = { disableDebate: true, allowAdminsToDebate: true };
    Object.assign(el.post.Group.configuration, permissions);
    const hidden = () => (el.$$("#pointUpMaterial") as HTMLElement).hidden;
    const input = el.$$("#up_point") as HTMLInputElement;
    input.value = "Draft";
    el.requestUpdate();
    await el.updateComplete;
    expect(hidden()).to.be.true;
    el.isAdmin = true;
    await el.updateComplete;
    expect(hidden()).to.be.false;
    expect((el.$$("#up_point") as HTMLInputElement).value).to.equal("Draft");
    el.wide = false;
    await el.updateComplete;
    expect((el.$$("#pointMobileMaterial") as HTMLElement).hidden).to.be.false;
    el.post.Group.configuration.allowAdminsToDebate = false;
    el.requestUpdate();
    await el.updateComplete;
    expect((el.$$("#pointMobileMaterial") as HTMLElement).hidden).to.be.true;
    Object.assign(el.post.Group.configuration, { ...permissions, hideDebate: true });
    el.requestUpdate();
    await el.updateComplete;
    expect(el.$$("#pointMobileMaterial")).to.equal(null);
  });

  it("keeps text and a recording after a late debate restriction", async () => {
    const el = await debate();
    const field = el.$$("#down_point") as HTMLInputElement;
    field.value = "Another location";
    attach(el, "Down", "audio", 19);
    const errors: string[] = [];
    const notice = (event: Event) => errors.push((event as CustomEvent).detail.text);
    document.addEventListener("yp-open-toast", notice);
    const writes: string[] = [];
    window.fetch = async url => {
      writes.push(String(url));
      return Response.json({ code: "GROUP_DEBATE_CLOSED", isError: true }, { status: 409 });
    };
    try {
      await el.addPoint(field.value, -1, undefined, 19);
      expect(writes).to.eql(["/api/pending/points/1"]);
      expect(errors).to.eql([el.t("pendingRestricted")]);
      expect(field.value).to.equal("Another location");
      expect(el.uploadedAudioDownId).to.equal(19);
      expect(el.addPointDisabled).to.be.false;
      expect(el.storedPoints).to.be.empty;
    } finally {
      document.removeEventListener("yp-open-toast", notice);
    }
  });

  for (const side of ["Up", "Down", "Mobile"] as const) {
    it(`restores both recording controls after clearing or submitting ${side} text`, async () => {
      const el = await debate(side !== "Mobile");
      const draft = el.$$("#" + side.toLowerCase() + "_point") as HTMLInputElement;
      const setText = async (text: string) => {
        draft.value = text;
        draft.dispatchEvent(new InputEvent("input", { bubbles: true }));
        await el.updateComplete;
      };
      const direction = side === "Down" ? -1 : 1;
      window.serverApi.addPoint = async () => newPoint(30, direction);
      await setText("A");
      await setText("A safer crossing");
      expect(mediaHidden(el, side)).to.eql([true, true]);
      await setText("");
      expect(mediaHidden(el, side)).to.eql([false, false]);
      for (const connected of [true, false]) {
        online(connected);
        await setText("Another idea");
        await el.addPoint(draft.value, direction, undefined, undefined);
        await el.updateComplete;
        expect(draft.value).to.equal("");
        expect(mediaHidden(el, side)).to.eql([false, false]);
      }
    });
  }

  for (const side of ["Up", "Down", "Mobile"] as const) {
    for (const kind of ["audio", "video"] as const) {
      it(`blocks text submission until the ${side} ${kind} upload settles`, async () => {
        const el = await debate(side !== "Mobile");
        if (side === "Mobile") el.pointUpOrDownSelected = "pointFor";
        const direction = side === "Down" ? -1 : 1;
        const field = el.$$("#" + side.toLowerCase() + "_point") as HTMLInputElement;
        const button = el.$$(side === "Mobile" ? ".submitButton" : ".submitButton[is-" + side.toLowerCase() + "]") as HTMLButtonElement;
        const upload = el.$$("#" + kind + "FileUpload" + side) as YpFileUpload;
        const sent: unknown[] = [];
        window.serverApi.addPoint = async (_, body) => { sent.push(body); return newPoint(73, direction); };
        upload.fire("file-upload-starting");
        field.value = "Text for this recording";
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        await el.updateComplete;
        expect(button.disabled).to.be.true;
        expect(field.hidden).to.be.false;
        expect(mediaHidden(el, side)).to.eql([kind === "video", kind === "audio"]);
        await el.addPoint(field.value, direction, undefined, undefined);
        online(false);
        await el.addPoint(field.value, direction, undefined, undefined);
        expect(offline.pending()).to.be.empty;
        expect(sent).to.be.empty;
        expect(field.value).to.equal("Text for this recording");
        online(true);
        upload.fire("success", { [kind + "Id"]: 99 });
        upload.fire("file-upload-complete");
        await el.updateComplete;
        expect(button.disabled).to.be.false;
        button.click();
        await waitUntil(() => sent.length === 1 && !el.addPointDisabled);
        expect(sent[0]).to.include({ content: "Text for this recording", value: direction, [kind + "Id"]: 99 });
        expect(field.value).to.equal("");
        expect(el[`uploaded${kind === "audio" ? "Audio" : "Video"}${side}Id`]).to.equal(undefined);
      });
    }
  }

  it("does not submit stale text if a recording is selected while the fingerprint loads", async () => {
    const el = await debate();
    const user = window.appUser;
    const fingerprint = user.getBrowserFingerprintData;
    let resume!: () => void;
    let sent = 0;
    window.serverApi.addPoint = async () => { sent++; return newPoint(75, 1); };
    const field = el.$$("#up_point") as HTMLInputElement;
    field.value = "Wait for this recording";
    try {
      for (const complete of [false, true]) {
        user.getBrowserFingerprintData = () => new Promise(resolve => { resume = () => resolve({}); });
        const writing = el.addPoint(field.value, 1, undefined, undefined);
        const upload = el.$$("#audioFileUploadUp") as YpFileUpload;
        upload.fire("file-upload-starting");
        if (complete) {
          upload.fire("success", { audioId: 41 });
          upload.fire("file-upload-complete");
        }
        resume();
        await writing;
        expect(sent).to.equal(0);
        expect(field.value).to.equal("Wait for this recording");
        expect(el.addPointDisabled).to.be.false;
        if (!complete) upload.fire("file-upload-complete");
      }
    } finally {
      user.getBrowserFingerprintData = fingerprint;
    }
  });

  it("keeps the opposite composer usable during an active upload", async () => {
    const el = await debate();
    const upload = el.$$("#audioFileUploadUp") as YpFileUpload;
    upload.fire("file-upload-starting");
    const opposing = el.$$("#down_point") as HTMLInputElement;
    opposing.value = "Different argument";
    opposing.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await el.updateComplete;
    expect(el.$$(".submitButton[is-down]")!.hasAttribute("disabled")).to.be.false;
    online(false);
    await el.addPoint(opposing.value, -1, undefined, undefined);
    expect(offline.pending()).to.have.length(1);
    expect(JSON.parse(offline.pending()[0].body)).to.include({ content: "Different argument", value: -1 });
    expect(el.audioUploadStartedUp).to.be.true;
    expect(mediaHidden(el, "Up")).to.eql([false, true]);
    upload.fire("file-upload-complete");
  });

  it("keeps the recording controls hidden for replacement text typed during a save", async () => {
    const el = await debate();
    const draft = el.$$("#up_point") as HTMLInputElement;
    draft.value = "Earlier text";
    let confirm!: (point: YpPointData) => void;
    window.serverApi.addPoint = async () => new Promise<YpPointData>(resolve => { confirm = resolve; });
    const saving = el.addPoint(draft.value, 1, undefined, undefined);
    await waitUntil(() => !!confirm);
    draft.value = "Keep this text";
    draft.dispatchEvent(new InputEvent("input", { bubbles: true }));
    confirm(newPoint(31, 1));
    await saving;
    await el.updateComplete;
    expect(draft.value).to.equal("Keep this text");
    expect(mediaHidden(el, "Up")).to.eql([true, true]);
  });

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
      expect(el[`audioUploadStarted${other}`]).to.equal(false);
      expect(cleared).to.equal(false);
    });
  }

  for (const side of ["Up", "Down", "Mobile"] as const) {
    it(`can switch recording types after cancelling an active ${side} upload`, async () => {
      const el = await debate(side !== "Mobile");
      if (side !== "Mobile") attach(el, side === "Up" ? "Down" : "Up", "audio", 35);
      for (const kind of ["audio", "video"] as const) {
        let finish!: (response: Response) => void;
        window.fetch = async (url, options) => String(url).includes("/createAndGetPreSignedUploadUrl")
          ? new Promise(resolve => { finish = resolve; }) : original(url, options);
        const control = el.$$("#" + kind + "FileUpload" + side) as YpFileUpload;
        const file = new File(["recording"], "clip.mp4", { type: kind + "/mp4" }) as YpUploadFileData;
        control._fileChange({ target: { files: [file] } });
        await control.updateComplete;
        await el.updateComplete;
        expect(el[`${kind}UploadStarted${side}`]).to.equal(true);
        expect(mediaHidden(el, side)).to.eql([kind === "video", kind === "audio"]);
        control.shadowRoot!.querySelector<HTMLElement>(".statusRow > md-icon-button")!.click();
        finish(Response.json({ presignedUrl: "/unused", [kind + "Id"]: 12 }));
        await el.updateComplete;
        expect(el[`${kind}UploadStarted${side}`]).to.equal(false);
        expect(control.files).to.be.empty;
        expect(mediaHidden(el, side)).to.eql([false, false]);
        if (side !== "Mobile") expect(side === "Up" ? el.uploadedAudioDownId : el.uploadedAudioUpId).to.equal(35);
      }
    });
  }

  for (const kind of ["audio", "video"] as const) {
    it(`invalidates the retained ${kind} ID when replacing a recording after a layout change`, async () => {
      const el = await debate();
      const first = attach(el, "Up", kind, 37);
      attach(el, "Down", "audio", 42);
      const selection = () => kind === "audio" ? el.uploadedAudioUpId : el.uploadedVideoUpId;
      el.wide = false;
      await el.updateComplete;
      el.wide = true;
      await el.updateComplete;
      const uploader = el.$$("#" + kind + "FileUploadUp") as YpFileUpload;
      expect(uploader).not.to.equal(first);
      expect(uploader.files).to.be.empty;
      uploader._fileChange({ target: { files: [] } });
      expect(selection()).to.equal(37);
      const file = new File(["replacement"], "new.mp4", { type: kind + "/mp4" }) as YpUploadFileData;
      let finish!: (value: Response) => void;
      window.fetch = () => new Promise(resolve => { finish = resolve; });
      uploader.addEventListener("error", event => event.stopPropagation());
      if (kind === "audio") uploader._dataFromMediaRecorder(file);
      else uploader._fileChange({ target: { files: [file] } });
      try {
        expect(selection()).to.equal(undefined);
        expect(el[`${kind}UploadStartedUp`]).to.equal(true);
      } finally {
        finish(Response.json({}));
      }
      await waitUntil(() => file.error);
      await el.updateComplete;
      expect(selection()).to.equal(undefined);
      expect(el.uploadedAudioDownId).to.equal(42);
      expect(el[`${kind}UploadStartedUp`]).to.equal(false);
      expect((el.$$(".submitButton[is-up]") as HTMLButtonElement).disabled).to.equal(true);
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
    expect(el.videoUploadStartedDown).to.equal(false);
    expect(cleared).to.equal(false);
    el.wide = false;
    await el.updateComplete;
    attach(el, "Mobile", "audio", 22);
    expect(el.uploadedAudioMobileId).to.equal(22);
    await el.addPoint("", -1, undefined, 22);
    expect(el.uploadedAudioMobileId).to.equal(undefined);
    expect(el.uploadedVideoDownId).to.equal(21);
  });

  it("keeps a replacement upload and a changed field while an online save is in flight", async () => {
    const el = await debate();
    const draft = el.$$("#up_point") as HTMLInputElement;
    draft.value = "Earlier draft";
    attach(el, "Up", "audio", 12);
    let confirm!: (point: YpPointData) => void;
    window.serverApi.addPoint = async () => new Promise<YpPointData>(resolve => { confirm = resolve; });
    const saving = el.addPoint(draft.value, 1, undefined, 12);
    await waitUntil(() => !!confirm);
    draft.value = "New draft";
    attach(el, "Up", "audio", 14);
    confirm(newPoint(29, 1));
    await saving;
    expect(el.uploadedAudioUpId).to.equal(14);
    expect(draft.value).to.equal("New draft");
    expect(el.totalCount).to.equal(1);
    expect(el.post.counter_points).to.equal(1);
  });

  it("keeps an unsent draft when leaving before the browser finishes preparing the request", async () => {
    const el = await debate();
    const field = el.$$("#up_point") as HTMLInputElement;
    field.value = "Keep me";
    let writes = 0;
    window.serverApi.addPoint = async () => { writes++; return newPoint(35, 1); };
    const saving = el.addPoint(field.value, 1, undefined, undefined);
    el.remove();
    await saving;
    expect(writes).to.equal(0);
    expect(field.value).to.equal("Keep me");
    expect(el.addPointDisabled).to.equal(false);
  });

  it("reconciles a confirmed argument while cached and reports the count when the post returns", async () => {
    const wide = matchMedia("(min-width: 900px)").matches;
    const el = await debate(wide);
    const parent = el.parentElement!;
    const actions = await fixture<YpPostActions>(html`<yp-post-actions
      .post=${{ ...el.post }} .onlyShowDebate=${true}></yp-post-actions>`);
    const draft = el.$$(wide ? "#up_point" : "#mobile_point") as HTMLInputElement;
    draft.value = "More shade";
    draft.dispatchEvent(new InputEvent("input", { bubbles: true }));
    let finish!: (point: YpPointData) => void;
    window.serverApi.addPoint = () => new Promise(resolve => { finish = resolve; });
    const saving = el.addPoint(draft.value, 1, undefined, undefined);
    await waitUntil(() => !!finish);
    el.remove();
    finish(newPoint(32, 1));
    await saving;
    await actions.updateComplete;
    expect(actions.post.counter_points).to.equal(1);
    const counts: number[] = [];
    parent.addEventListener("yp-debate-info", event => counts.push((event as CustomEvent).detail.count));
    parent.append(el);
    await el.updateComplete;
    expect(draft.value).to.equal("");
    expect(el.storedPoints?.map(point => point.id)).to.eql([32]);
    expect(el.post.counter_points).to.equal(1);
    expect(el.totalCount).to.equal(1);
    expect(counts).to.eql([1]);
    expect(el.addPointDisabled).to.equal(false);
    expect(el.scrollToId).not.to.equal(32);
  });

  for (const included of [true, false]) {
    it(`counts an online argument once during a replacement debate load (in snapshot: ${included})`, async () => {
      const first = await debate();
      let finish!: (point: YpPointData) => void;
      window.serverApi.addPoint = () => new Promise(resolve => { finish = resolve; });
      const saving = first.addPoint("More shade", 1, undefined, undefined);
      await waitUntil(() => !!finish);
      first.remove();
      let reply!: (result: YpGetPointsResponse) => void;
      window.serverApi.getPoints = () => new Promise(resolve => { reply = resolve; });
      const next = await fixture<YpPostPoints>(html`<yp-post-points .post=${first.post}></yp-post-points>`);
      await waitUntil(() => !!reply);
      const point = newPoint(314, 1);
      finish(point);
      await saving;
      expect(next.totalCount).to.equal(1);
      reply({ points: included ? [point] : [], count: included ? 1 : 0 });
      await waitUntil(() => !next.fetchActive);
      expect(next.storedPoints?.map(item => item.id)).to.eql([314]);
      expect(next.totalCount).to.equal(1);
      expect(next.post.counter_points).to.equal(1);
    });
  }

  it("publishes an online argument to the debate that replaced its submitting editor", async () => {
    const first = await debate();
    const field = first.$$("#up_point") as HTMLInputElement;
    field.value = "More shade";
    let finish!: (point: YpPointData) => void;
    window.serverApi.addPoint = () => new Promise(resolve => { finish = resolve; });
    const saving = first.addPoint(field.value, 1, undefined, undefined);
    await waitUntil(() => !!finish);
    first.remove();
    const replacement = await debate();
    const unrelated = await debate(true, 2);
    const otherDraft = replacement.$$("#up_point") as HTMLInputElement;
    otherDraft.value = "Keep typing";
    const point = newPoint(313, 1);
    finish(point);
    await saving;
    expect(replacement.storedPoints?.map(item => item.id)).to.eql([313]);
    expect(replacement.totalCount).to.equal(1);
    expect(unrelated.storedPoints).to.be.empty;
    expect(first.totalCount).to.equal(1);
    expect(field.value).to.equal("");
    expect(otherDraft.value).to.equal("Keep typing");
    document.dispatchEvent(new CustomEvent("yp-update-points-for-post", { detail: { postId: 1, point } }));
    expect(replacement.storedPoints).to.have.length(1);
    expect(replacement.post.counter_points).to.equal(1);
  });

  it("keeps a replacement draft and upload while updating a cached debate exactly once", async () => {
    const el = await debate();
    const field = el.$$("#down_point") as HTMLInputElement;
    field.value = "Sent text";
    attach(el, "Down", "video", 12);
    let finish!: (point: YpPointData) => void;
    window.serverApi.addPoint = () => new Promise(resolve => { finish = resolve; });
    const saving = el.addPoint(field.value, -1, 12, undefined);
    await waitUntil(() => !!finish);
    field.value = "Next draft";
    attach(el, "Down", "video", 14);
    const point = newPoint(33);
    document.dispatchEvent(new CustomEvent("yp-update-points-for-post", { detail: { postId: 1, point } }));
    el.remove();
    finish(point);
    await saving;
    expect(el.storedPoints?.map(item => item.id)).to.eql([33]);
    expect(el.totalCount).to.equal(1);
    expect(field.value).to.equal("Next draft");
    expect(el.uploadedVideoDownId).to.equal(14);
  });

  for (const change of ["account", "post", "failure"] as const) {
    it(`preserves a cached draft after ${change === "failure" ? "a failed write" : "a change of " + change}`, async () => {
      const el = await debate();
      const original = window.appUser.user;
      const field = el.$$("#up_point") as HTMLInputElement;
      field.value = "Keep me";
      let finish!: (point: YpPointData) => void;
      window.serverApi.addPoint = () => new Promise(resolve => { finish = resolve; });
      const saving = el.addPoint(field.value, 1, undefined, undefined);
      await waitUntil(() => !!finish);
      el.remove();
      try {
        if (change === "account") window.appUser.user = { ...original!, id: 2 };
        if (change === "post") el.post = { ...el.post, id: 2 };
        finish(change === "failure" ? { isError: true } as unknown as YpPointData : newPoint(34, 1));
        await saving;
        expect(field.value).to.equal("Keep me");
        expect(el.post.counter_points).to.equal(0);
        expect(el.storedPoints ?? []).to.be.empty;
      } finally {
        window.appUser.user = original;
      }
    });
  }

  it("leaves drafts in place when the browser cannot store a pending argument", async () => {
    const el = await debate();
    attach(el, "Up", "video", 34);
    const save = offline.save;
    try {
      offline.save = () => false;
      online(false);
      await el.addPoint("", 1, 34, undefined);
      expect(el.uploadedVideoUpId).to.equal(34);
      expect(el.videoUploadStartedUp).to.equal(false);
      expect(el.addPointDisabled).to.equal(false);
    } finally {
      offline.save = save;
    }
  });
});

function newPoint(id = 15, value = -1) {
  const point = { ...YpTestHelpers.getPoint(), id, value, user_id: 1, post_id: 1, group_id: 1, content: "More shade" };
  point.PointRevisions![0].content = point.content;
  return point;
}

async function queuePoint(el: YpPostPoints, point: YpPointData) {
  online(false);
  await el.addPoint(point.content, point.value, undefined, undefined);
  online(true);
  window.fetch = async (url, options) => {
    if (String(url).endsWith("/isloggedin")) return Response.json({ id: 1 });
    if (url === "/api/posts/1") return Response.json({ id: 1, group_id: 1 });
    if (url === "/api/groups/1/configuration") return Response.json(el.post.Group.configuration);
    if (String(url).endsWith("/api/pending/points/1")) return Response.json(point);
    return original(url, options);
  };
  return offline.pending()[0];
}

describe("reviewing a queued argument on the open post", () => {
  it("retries a failed cached refresh and accepts ranked snapshots that omit the new point", async () => {
    const el = await debate();
    const parent = el.parentElement!;
    const pending = await queuePoint(el, newPoint(801));
    el.remove();
    expect(await offline.send(pending)).to.equal("sent");
    let reads = 0;
    window.serverApi.getPoints = async () => ++reads === 1
      ? null : { points: [newPoint(802)], count: 101 };
    parent.append(el);
    await el.updateComplete;
    expect(el.totalCount).to.equal(0);
    el.remove();
    parent.append(el);
    await el.updateComplete;
    expect(reads).to.equal(2);
    expect(el.totalCount).to.equal(101);
    el.remove();
    parent.append(el);
    await el.updateComplete;
    expect(reads).to.equal(2);
  });

  it("refreshes only the cached debate that missed a confirmed argument", async () => {
    const el = await debate();
    const other = await debate(true, 2);
    const parent = el.parentElement!;
    const otherParent = other.parentElement!;
    const point = newPoint();
    const pending = await queuePoint(el, point);
    el.remove();
    other.remove();
    const reads: number[] = [];
    window.serverApi.getPoints = async id => {
      reads.push(id);
      return { points: [point], count: 1 };
    };
    expect(await offline.send(pending)).to.equal("sent");
    otherParent.append(other);
    parent.append(el);
    await Promise.all([el.updateComplete, other.updateComplete]);
    expect(reads).to.eql([1]);
    await waitUntil(() => el.totalCount === 1);
    expect(el.downPoints?.map(p => p.id)).to.eql([point.id]);
    el.remove();
    parent.append(el);
    await el.updateComplete;
    expect(reads).to.eql([1]);
    expect(other.totalCount).to.equal(0);
  });

  it("inserts the first opposing argument once and preserves the next draft", async () => {
    const el = await debate();
    const other = await debate(true, 2);
    const actions = await fixture<YpPostActions>(html`<yp-post-actions
      .post=${{ ...el.post }} .onlyShowDebate=${true}></yp-post-actions>`);
    const point = newPoint();
    const pending = await queuePoint(el, point);
    const draft = el.$$("#down_point") as HTMLInputElement;
    draft.value = "Keep writing";
    attach(el, "Up", "audio", 52);
    const updates: { count: number; firstPoint: YpPointData }[] = [];
    el.addEventListener("yp-debate-info", e => updates.push((e as CustomEvent).detail));
    expect(await offline.send(pending)).to.equal("sent");
    document.dispatchEvent(new CustomEvent("yp-update-points-for-post", { detail: { postId: 1, point } }));
    await Promise.all([el.updateComplete, actions.updateComplete]);
    expect(offline.pending()).to.have.length(0);
    expect(el.storedPoints?.map(p => p.id)).to.deep.equal([15]);
    expect(el.downPoints?.[0].latestContent).to.equal("More shade");
    expect(el.storedDownPointsCount).to.equal(1);
    expect(el.totalCount).to.equal(1);
    expect(el.post.counter_points).to.equal(1);
    expect(updates.map(u => [u.count, u.firstPoint.id])).to.deep.equal([[1, 15]]);
    expect(actions.$$("md-badge")?.hasAttribute("hidden")).to.be.false;
    expect(actions.$$(".action-debate md-filled-tonal-icon-button")
      ?.getAttribute("aria-label")).to.include("(1)");
    expect(other.storedPoints).to.have.length(0);
    expect(other.post.counter_points).to.equal(0);
    expect(draft.value).to.equal("Keep writing");
    expect(el.uploadedAudioUpId).to.equal(52);
  });

  it("keeps the full debate count when only one page was loaded on mobile", async () => {
    window.serverApi.getPoints = async (_id, countOnly) => countOnly
      ? { count: 9 } : { points: [newPoint(13)], count: 8 };
    const el = await debate(false);
    const pending = await queuePoint(el, newPoint(14, 1));
    expect(await offline.send(pending)).to.equal("sent");
    await waitUntil(() => el.totalCount === 9);
    expect(el.points?.map(p => p.id)).to.deep.equal([14, 13]);
    expect(el.totalCount).to.equal(9);
    expect(el.post.counter_points).to.equal(9);
    expect(el.storedUpPointsCount).to.equal(1);
    expect(el.storedDownPointsCount).to.equal(1);
  });

  it("discards an old detached snapshot that missed a confirmed point and refreshes on return", async () => {
    const el = await debate();
    const parent = el.parentElement!;
    const second = await debate();
    const point = newPoint(203, 1);
    const pending = await queuePoint(el, point);
    let finish!: (result: YpGetPointsResponse) => void;
    window.serverApi.getPoints = async () => new Promise(resolve => { finish = resolve; });
    const reading = el._getPoints();
    el.remove();
    const counts: number[] = [];
    const listener = (event: Event) => counts.push((event as CustomEvent).detail.count);
    document.addEventListener("yp-debate-info", listener);
    try {
      expect(await offline.send(pending)).to.equal("sent");
      expect(second.totalCount).to.equal(1);
      finish({ points: [], count: 0 });
      await reading;
      expect(counts).to.eql([1]);
      let reads = 0;
      window.serverApi.getPoints = async () => { reads++; return { points: [point], count: 1 }; };
      parent.append(el);
      await waitUntil(() => el.totalCount === 1);
      expect(counts).to.eql([1, 1]);
      expect(reads).to.equal(1);
      expect(el.storedPoints?.map(p => p.id)).to.eql([203]);
    } finally {
      document.removeEventListener("yp-debate-info", listener);
    }
  });

  it("retains the confirmation when an earlier read finishes later", async () => {
    const el = await debate();
    const pending = await queuePoint(el, newPoint());
    let finish!: (value: YpGetPointsResponse) => void;
    window.serverApi.getPoints = async () => new Promise<YpGetPointsResponse>(resolve => { finish = resolve; });
    const read = el._getPoints();
    expect(await offline.send(pending)).to.equal("sent");
    finish({ points: [], count: 0 });
    await read;
    expect(el.downPoints?.map(p => p.id)).to.deep.equal([15]);
    expect(el.post.counter_points).to.equal(1);
  });

  it("shows a confirmed text argument even when the reply has no revision history", async () => {
    const el = await debate();
    const point = newPoint();
    point.PointRevisions = undefined;
    expect(await offline.send(await queuePoint(el, point))).to.equal("sent");
    expect(el.downPoints?.[0].latestContent).to.equal(point.content);
    expect(el.totalCount).to.equal(1);
  });

  it("reloads an empty debate if the reply has only the new argument ID", async () => {
    const el = await debate();
    const point = newPoint();
    const pending = await queuePoint(el, point);
    const fetch = window.fetch;
    window.fetch = async (url, options) => String(url).endsWith("/api/pending/points/1")
      ? Response.json({ id: point.id }) : fetch(url, options);
    window.serverApi.getPoints = async () => ({ points: [point], count: 1 });
    expect(await offline.send(pending)).to.equal("sent");
    await waitUntil(() => el.totalCount === 1);
    expect(el.downPoints?.[0].id).to.equal(point.id);
    expect(el.post.counter_points).to.equal(1);
  });

  it("does not count a queued argument twice when a delayed read already contains it", async () => {
    const el = await debate();
    const point = newPoint();
    const pending = await queuePoint(el, point);
    let finish!: (value: YpGetPointsResponse) => void;
    window.serverApi.getPoints = async () => new Promise<YpGetPointsResponse>(resolve => { finish = resolve; });
    const read = el._getPoints();
    expect(await offline.send(pending)).to.equal("sent");
    expect(el.totalCount).to.equal(1);
    finish({ points: [point, newPoint(19, 1)], count: 2 });
    await read;
    expect(el.storedPoints?.map(p => p.id)).to.deep.equal([15, 19]);
    expect(el.post.counter_points).to.equal(2);
  });

  for (const alreadyCounted of [true, false]) {
    it(`reconciles an unseen confirmation against the current ranked count (counted: ${alreadyCounted})`, async () => {
      const ranked = Array.from({ length: 100 }, (_, i) => newPoint(1000 + i, 1));
      const point = newPoint(1200, 1);
      window.serverApi.getPoints = async () => ({ points: ranked, count: alreadyCounted ? 102 : 101 });
      const el = await debate();
      const draft = el.$$("#up_point") as HTMLInputElement;
      draft.value = "Keep typing";
      const counts: number[] = [];
      el.addEventListener("yp-debate-info", event => counts.push((event as CustomEvent).detail.count));
      const reads: unknown[] = [];
      window.serverApi.getPoints = async (id, countOnly) => {
        reads.push([id, countOnly]);
        return { count: 102 };
      };
      offline.confirmPoint(1, point);
      await waitUntil(() => counts.length === 1);
      expect(el.totalCount).to.equal(102);
      expect(el.post.counter_points).to.equal(102);
      expect(counts).not.to.include(103);
      expect(el.storedPoints?.filter(p => p.id === point.id)).to.have.length(1);
      expect(draft.value).to.equal("Keep typing");
      offline.confirmPoint(1, point);
      expect(reads).to.eql([[1, true]]);
    });
  }

  it("retries a failed ranked count on reconnect without resending or duplicating the argument", async () => {
    window.serverApi.getPoints = async () => ({ points: [newPoint(110)], count: 101 });
    const el = await debate();
    const parent = el.parentElement!;
    const refresh = window.appGlobals.groupNeedsRefresh;
    const counts: number[] = [];
    el.addEventListener("yp-debate-info", event => counts.push((event as CustomEvent).detail.count));
    let requests = 0;
    window.serverApi.getPoints = async (_id, countOnly) => {
      expect(countOnly).to.equal(true);
      return ++requests === 1 ? null : { count: 102 };
    };
    try {
      window.appGlobals.groupNeedsRefresh = false;
      offline.confirmPoint(1, newPoint(111));
      await waitUntil(() => window.appGlobals.groupNeedsRefresh);
      expect(counts).to.be.empty;
      el.remove();
      parent.append(el);
      await waitUntil(() => el.totalCount === 102);
      expect(counts).to.eql([102]);
      expect(el.storedPoints?.map(p => p.id)).to.eql([111, 110]);
      el.remove();
      parent.append(el);
      expect(requests).to.equal(2);
    } finally {
      window.appGlobals.groupNeedsRefresh = refresh;
    }
  });

  it("ignores a delayed count after a newer confirmation or a missed event in a cached debate", async () => {
    window.serverApi.getPoints = async () => ({ points: [newPoint(710)], count: 101 });
    const el = await debate();
    const parent = el.parentElement!;
    const requests: { url: string; cache?: RequestCache; reply: (value: Response) => void }[] = [];
    const api = new YpServerApi();
    window.serverApi.getPoints = api.getPoints.bind(api);
    window.fetch = (url, options) => new Promise(resolve => {
      requests.push({ url: String(url), cache: options?.cache, reply: resolve });
    });
    const counts: number[] = [];
    const listener = (event: Event) => counts.push((event as CustomEvent).detail.count);
    document.addEventListener("yp-debate-info", listener);
    try {
      offline.confirmPoint(1, newPoint(711));
      offline.confirmPoint(1, newPoint(712));
      expect(requests.map(({ url, cache }) => [url, cache])).to.eql([
        ["/api/posts/1/points?countOnly=true", "no-store"], ["/api/posts/1/points?countOnly=true", "no-store"],
      ]);
      expect(counts).to.be.empty;
      requests[1].reply(Response.json({ count: 103 }));
      await waitUntil(() => el.totalCount === 103);
      requests[0].reply(Response.json({ count: 102 }));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(counts).to.eql([103]);
      offline.confirmPoint(1, newPoint(713));
      el.remove();
      offline.confirmPoint(1, newPoint(714));
      requests[2].reply(Response.json({ count: 104 }));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(counts).to.eql([103]);
      parent.append(el);
      await waitUntil(() => requests.length === 4);
      expect(requests[3].url).to.equal("/api/posts/1/points");
      requests[3].reply(Response.json({ points: [newPoint(714)], count: 105 }));
      await waitUntil(() => el.totalCount === 105);
      expect(counts).to.eql([103, 105]);
    } finally {
      document.removeEventListener("yp-debate-info", listener);
    }
  });

  for (const snapshotCount of [120, 121]) {
    it(`publishes only the reconciled count when a ranked snapshot with ${snapshotCount} arguments misses the confirmation`, async () => {
      window.serverApi.getPoints = async () => ({ points: [newPoint(11)], count: 120 });
      const el = await debate();
      const pending = await queuePoint(el, newPoint());
      const counts: number[] = [];
      el.addEventListener("yp-debate-info", event => counts.push((event as CustomEvent).detail.count));
      let finish!: (value: YpGetPointsResponse) => void;
      window.serverApi.getPoints = async (_id, countOnly) => countOnly
        ? { count: 121 } : new Promise<YpGetPointsResponse>(resolve => { finish = resolve; });
      const read = el._getPoints();
      expect(await offline.send(pending)).to.equal("sent");
      finish({ points: [newPoint(11)], count: snapshotCount });
      await read;
      await waitUntil(() => counts.includes(121));
      expect(counts).to.eql([121]);
      expect(el.storedPoints?.map(p => p.id)).to.deep.equal([15, 11]);
      expect(el.post.counter_points).to.equal(121);
    });
  }

  it("refreshes the ranked page when newer points include an already-counted argument", async () => {
    const ranked = Array.from({ length: 100 }, (_, index) => ({
      ...newPoint(index + 1, 1), created_at: new Date(1000 + index),
    }));
    const lowerRanked = { ...newPoint(101, 1), created_at: new Date(2000) };
    const latest = { ...newPoint(102, 1), created_at: new Date(3000) };
    window.serverApi.getPoints = async () => ({ points: ranked, count: 101 });
    const el = await debate();
    const draft = el.$$("#up_point") as HTMLInputElement;
    draft.value = "Still typing";
    expect(el.storedPoints).to.have.length(100);
    expect(el.totalCount).to.equal(101);
    let incremental = 0;
    window.serverApi.getNewPoints = async () => {
      incremental++;
      return [lowerRanked, latest];
    };
    window.serverApi.getPoints = async () => ({ points: [latest, ...ranked.slice(0, 99)], count: 102 });
    document.dispatchEvent(new CustomEvent("yp-update-points-for-post", { detail: { postId: 1 } }));
    await waitUntil(() => el.upPoints?.[0]?.id === 102);
    expect(el.totalCount).to.equal(102);
    expect(el.post.counter_points).to.equal(102);
    expect(el.storedUpPointsCount).to.equal(100);
    expect(incremental).to.equal(0);
    expect(draft.value).to.equal("Still typing");
  });

  for (const wide of [true, false]) {
    it(`keeps the completed transcript and its open editor after a new ${wide ? "desktop" : "mobile"} argument`, async () => {
      window.serverApi.getPoints = async () => ({ points: [newPoint()], count: 1 });
      const el = await debate(wide);
      el._processStoredPoints();
      await el.updateComplete;
      const updated = newPoint();
      updated.PointRevisions![0].content = "Completed transcript";
      window.fetch = async (url, options) => String(url).endsWith("/15/audioTranscriptStatus")
        ? Response.json({ point: updated }) : original(url, options);
      el.$$(wide ? "#listDown" : "#listMobile")!.scrollIntoView();
      await waitUntil(() => !!el.$$("#point15 yp-point"));
      const editor = el.$$("#point15 yp-point") as YpPoint;
      await editor._checkTranscriptStatus();
      await editor.updateComplete;
      expect(editor.isEditing).to.equal(true);
      const field = editor.$$("#pointContentEditor") as HTMLInputElement;
      expect(field.value).to.equal("Completed transcript");
      field.value = "Author correction";
      document.dispatchEvent(new CustomEvent("yp-update-points-for-post", {
        detail: { postId: 1, point: newPoint(16) },
      }));
      await waitUntil(() => !!el.$$("#point16 yp-point"));
      expect(el.storedPoints?.find(p => p.id === 15)?.latestContent).to.equal("Completed transcript");
      expect((wide ? el.downPoints : el.points)?.find(p => p.id === 15)?.latestContent)
        .to.equal("Completed transcript");
      expect(el.$$("#point15 yp-point") === editor).to.equal(true);
      expect(editor.isEditing).to.equal(true);
      expect((editor.$$("#pointContentEditor") as HTMLInputElement).value).to.equal("Author correction");
      expect(el.post.counter_points).to.equal(2);
    });
  }

  it("preserves a transcript completed while a ranked snapshot is in flight", async () => {
    window.serverApi.getPoints = async () => ({ points: [newPoint()], count: 101 });
    const el = await debate();
    let finish!: (reply: YpGetPointsResponse) => void;
    window.serverApi.getPoints = () => new Promise<YpGetPointsResponse>(resolve => { finish = resolve; });
    const refreshing = el._getNewPoints();
    const updated = newPoint();
    updated.PointRevisions![0].content = updated.latestContent = "Completed transcript";
    el.dispatchEvent(new CustomEvent("yp-update-point-in-list", { detail: updated }));
    finish({ points: [newPoint(16), newPoint()], count: 102 });
    await refreshing;
    expect(el.storedPoints?.find(p => p.id === 15)?.latestContent).to.equal("Completed transcript");
    expect(el.post.counter_points).to.equal(102);
  });

  for (const refreshing of [false, true]) {
    it(`finds an earlier argument after a local confirmation${refreshing ? " during a ranked read" : ""}`, async () => {
      const [initial, other, own] = await Response.json([1, 2, 3].map(second => ({
        ...newPoint(900 + second, second === 2 ? 1 : -1),
        created_at: new Date(2026, 0, 1, 12, 0, second),
      }))).json() as YpPointData[];
      const snapshot = { points: [initial], count: 1 };
      window.serverApi.getPoints = async () => snapshot;
      const el = await debate();
      const pending = await queuePoint(el, own);
      let finish!: () => void;
      const held = new Promise<void>(resolve => { finish = resolve; });
      window.serverApi.getPoints = async () => { await held; return snapshot; };
      const read = refreshing ? el._getPoints() : undefined;
      expect(await offline.send(pending)).to.equal("sent");
      finish();
      await read;
      expect(el.storedPoints?.map(p => p.id)).to.eql([own.id, initial.id]);

      const cursors: Date[] = [];
      window.serverApi.getNewPoints = async (_, cursor) => {
        cursors.push(cursor);
        return [other, own].filter(point => point.created_at > cursor);
      };
      await el._getNewPoints();
      await el._getNewPoints();
      expect(cursors).to.eql([initial.created_at, own.created_at]);
      expect(el.upPoints?.map(p => p.id)).to.eql([other.id]);
      expect(el.downPoints?.map(p => p.id)).to.eql([own.id, initial.id]);
      expect(el.post.counter_points).to.equal(3);
    });
  }

  it("ignores a late pagination response after replacing the ranked snapshot", async () => {
    const initial = newPoint(904);
    const later = { ...newPoint(905), created_at: new Date(initial.created_at.getTime() + 1000) };
    window.serverApi.getPoints = async () => ({ points: [initial], count: 2 });
    const el = await debate();
    let finish!: (result: YpGetPointsResponse) => void;
    window.serverApi.getMorePoints = () => new Promise(resolve => { finish = resolve; });
    const page = el._getMorePoints();
    window.serverApi.getPoints = async () => ({ points: [initial], count: 1 });
    await el._getPoints();
    finish({ points: [later], count: 2 });
    await page;
    expect(el.latestPointCreatedAt).to.equal(initial.created_at);
    expect(el.storedPoints?.map(p => p.id)).to.eql([initial.id]);
  });

  it("only counts new debate arguments from an incremental notification", async () => {
    window.serverApi.getPoints = async () => ({ points: [newPoint()], count: 1 });
    const el = await debate();
    window.serverApi.getNewPoints = async () => [newPoint(), newPoint(16, 0), newPoint(17, 1)];
    document.dispatchEvent(new CustomEvent("yp-update-points-for-post", { detail: { postId: 1 } }));
    await waitUntil(() => el.upPoints?.[0]?.id === 17);
    expect(el.storedPoints?.map(p => p.id)).to.deep.equal([17, 15]);
    expect(el.post.counter_points).to.equal(2);
    expect(el.storedDownPointsCount).to.equal(1);
  });

  it("ignores an incremental notification that finishes on another post", async () => {
    window.serverApi.getPoints = async id => id === 1 ? { points: [newPoint()], count: 1 } : { points: [], count: 0 };
    const el = await debate();
    let reply!: (points: YpPointData[]) => void;
    window.serverApi.getNewPoints = async () => new Promise<YpPointData[]>(resolve => { reply = resolve; });
    document.dispatchEvent(new CustomEvent("yp-update-points-for-post", { detail: { postId: 1 } }));
    el.post = { ...el.post, id: 2, counter_points: 0 };
    await waitUntil(() => el.totalCount === 0);
    reply([newPoint(17)]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(el.storedPoints).to.have.length(0);
    expect(el.post.counter_points).to.equal(0);
  });

  it("leaves the debate untouched if the reply identifies a different post", async () => {
    const el = await debate();
    const pending = await queuePoint(el, { ...newPoint(), post_id: 2 });
    expect(await offline.send(pending)).to.equal("failed");
    expect(offline.pending()).to.have.length(1);
    expect(el.storedPoints).to.have.length(0);
    expect(el.totalCount).to.equal(0);
    expect(el.post.counter_points).to.equal(0);
  });
});
