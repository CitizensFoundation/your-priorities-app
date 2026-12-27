import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import type { YpMediaRecorder } from "../../src/yp-media-recorder/yp-media-recorder.js";
import type { YpFileUpload } from "../../src/yp-file-upload/yp-file-upload.js";
import { YpPostPoints } from "../../src/yp-post/yp-post-points.js";
import { YpServerApi } from "../../src/common/YpServerApi.js";
import "../../src/yp-media-recorder/yp-media-recorder.js";
import "../../src/yp-file-upload/yp-file-upload.js";

const capture = navigator.mediaDevices.getUserMedia;
const supports = MediaRecorder.isTypeSupported;
const options = { audioRecording: true, videoRecording: false, maxLength: 60 };

beforeEach(() => {
  window.appGlobals = {
    locale: "en", theme: {}, i18nTranslation: { t: (key: string) => key }, activity() {},
  } as unknown as typeof window.appGlobals;
  window.serverApi = new YpServerApi();
  MediaRecorder.isTypeSupported = () => true;
});

afterEach(() => {
  fixtureCleanup();
  navigator.mediaDevices.getUserMedia = capture;
  MediaRecorder.isTypeSupported = supports;
});

it("waits for queued encoders, rejects invalid replies and stops on cancellation", async () => {
  const upload = await fixture<YpFileUpload>(html`<yp-file-upload></yp-file-upload>`);
  const cancel = new AbortController();
  const invalid = [null, true, {}, { status: null, statusDetail: "" }, { status: "" },
    { statusDetail: "unexpected" }, { status: "Error" }, { status: "Failed" }, { status: "Canceled" },
    { error: true, statusDetail: "" }, { isError: true, status: "Complete" }];
  const counts = new Map<string, number>();
  window.serverApi.getTranscodingJobStatus = async (_, __, job) => {
    const poll = (counts.get(job) ?? 0) + 1;
    counts.set(job, poll);
    if (job === "cancel") cancel.abort();
    if (job === "queued" || job === "cancel") {
      return [{ statusDetail: "" }, { status: "Processing" }, { status: "Complete" }][poll - 1];
    }
    return poll === 1 ? invalid[Number(job)] : { status: "Complete" };
  };
  const poll = (job: string) => upload["waitForTranscoding"]("videos", 9, job,
    job === "cancel" ? cancel.signal : new AbortController().signal);
  const [queued, cancelled, ...failed] = await Promise.allSettled([
    poll("queued"), poll("cancel"), ...invalid.map((_, i) => poll(String(i))),
  ]);
  expect(queued).to.deep.equal({ status: "fulfilled", value: { status: "Complete" } });
  expect(counts.get("queued")).to.equal(3);
  expect(cancelled).to.deep.equal({ status: "fulfilled", value: undefined });
  expect(counts.get("cancel")).to.equal(1);
  failed.forEach((result, index) => {
    expect(result.status, JSON.stringify(invalid[index])).to.equal("rejected");
    expect(counts.get(String(index))).to.equal(1);
  });
});

it("uses numeric and string recording limits for both the dialog and countdown", async () => {
  const recorder = await fixture<YpMediaRecorder>(html`<yp-media-recorder></yp-media-recorder>`);
  for (const [maxLength, seconds] of [
    ["60", 60], ["30", 30], [" 45 ", 45], [72, 72], ["2.5", 3],
    ["", 600], ["0", 600], [-2, 600], ["bad", 600], ["Infinity", 600],
  ] as const) {
    await recorder.open({ ...options, videoRecording: true, audioRecording: false, maxLength });
    expect(recorder.maxLength).to.equal(seconds);
    expect(recorder.recordSecondsLeft).to.equal(seconds);
    expect(recorder.shadowRoot!.textContent).to.contain("recordingLimit " + seconds);
  }
});

it("passes the group's audio and video point limits through the upload controls", async () => {
  const points = new YpPostPoints();
  const configuration = {
    allowPointAudioUploads: true, allowPointVideoUploads: true,
    audioPointUploadLimitSec: "37", videoPointUploadLimitSec: "30",
  };
  points.post = { Group: { configuration } } as unknown as YpPostData;
  const controls = await fixture(html`<div>
    ${points.renderAudioUpload("Up", false, undefined, "Audio")}
    ${points.renderVideoUpload("Up", false, undefined, "Video", undefined)}
  </div>`);
  const recorder = await fixture<YpMediaRecorder>(html`<yp-media-recorder></yp-media-recorder>`);
  const dialogs = window.appDialogs;
  try {
    window.appDialogs = {
      getMediaRecorderAsync(callback: (dialog: YpMediaRecorder) => void) { callback(recorder); },
    } as unknown as typeof dialogs;
    for (const [kind, seconds] of [["audio", 37], ["video", 30]] as const) {
      const upload = controls.querySelector<YpFileUpload>("#" + kind + "FileUploadUp")!;
      expect(upload.containerType).to.equal("points");
      upload._openMediaRecorder();
      await recorder.updateComplete;
      expect(recorder.maxLength).to.equal(seconds);
    }
  } finally {
    window.appDialogs = dialogs;
  }
});

it("asks only after a deliberate action and keeps a file fallback on permission denial", async () => {
  let prompts = 0, files = 0;
  navigator.mediaDevices.getUserMedia = async () => {
    prompts++;
    throw new DOMException("Denied", "NotAllowedError");
  };
  const el = await fixture<YpMediaRecorder>(html`<yp-media-recorder></yp-media-recorder>`);
  await el.open({ ...options, uploadFileFunction: () => files++ });
  expect(prompts).to.equal(0);
  await el.setupRecorders();
  await el.updateComplete;
  expect(el.shadowRoot!.querySelector("[role=alert]")!.textContent).to.contain("captureDenied");
  el.shadowRoot!.querySelector<HTMLElement>("#uploadFile")!.click();
  expect(files).to.equal(1);
  expect(prompts).to.equal(1);
  MediaRecorder.isTypeSupported = () => false;
  await el.open({ ...options, uploadFileFunction: () => files++ });
  expect(el.shadowRoot!.querySelector("#enable")).to.equal(null);
  el.shadowRoot!.querySelector<HTMLElement>("#uploadFile")!.click();
  expect(files).to.equal(2);
  expect(prompts).to.equal(1);
});

it("stops a stream that arrives after cancel, reopen or disconnect", async () => {
  let stopped = 0;
  let resolve!: (value: MediaStream) => void;
  navigator.mediaDevices.getUserMedia = () => new Promise(r => resolve = r);
  const stream = { getTracks: () => [{ stop: () => stopped++ }] } as unknown as MediaStream;
  const el = await fixture<YpMediaRecorder>(html`<yp-media-recorder></yp-media-recorder>`);
  await el.open(options);
  const first = el.setupRecorders();
  el._close();
  await el.open(options);
  resolve(stream);
  await first;
  expect(stopped).to.equal(1);
  expect(el.mediaStream).to.be.undefined;
  const second = el.setupRecorders();
  el.remove();
  resolve(stream);
  await second;
  expect(stopped).to.equal(2);
});

it("ignores superseded uploads and retries the selected file without losing its data", async () => {
  const el = await fixture<YpFileUpload>(html`<yp-file-upload audioUpload></yp-file-upload>`);
  const pending: Array<(data: unknown) => void> = [];
  let finished = 0;
  const errors: unknown[] = [];
  el.addEventListener("error", event => {
    // Consume the upload component's documented error event as an editor does.
    event.stopPropagation();
    errors.push((event as unknown as CustomEvent).detail.error);
  });
  el.addEventListener("file-upload-complete", () => finished++);
  window.serverApi.createPresignUrl = () => new Promise(resolve => pending.push(resolve));
  const obsolete = new File(["first"], "one.mp4", { type: "audio/mp4" });
  const latest = new File(["second"], "two.mp4", { type: "audio/mp4" });
  el._dataFromMediaRecorder(obsolete);
  el._dataFromMediaRecorder(latest);
  expect(el.files).to.eql([latest]);
  expect(finished).to.equal(1);
  pending[0]({ presignedUrl: "/should-not-upload", audioId: 1 });
  pending[1](null);
  await waitUntil(() => el.files[0].error);
  await el.updateComplete;
  expect(el.files[0].xhr).to.be.undefined;
  expect(el.currentAudioId).to.be.undefined;
  expect(el.indeterminateProgress).to.be.false;
  expect(finished).to.equal(2);
  expect(errors).to.have.length(1);
  expect(errors[0]).to.be.instanceOf(Error);
  const [retry, cancel] = el.shadowRoot!.querySelectorAll<HTMLElement>(".commands md-outlined-icon-button");
  retry.click();
  expect(pending).to.have.length(3);
  expect(el.files[0].error).to.be.false;
  expect(await el.files[0].text()).to.equal("second");
  cancel.click();
  pending[2]({ presignedUrl: "/should-not-upload", audioId: 2 });
  await el.updateComplete;
  expect(el.files).to.be.empty;
  expect(el.currentAudioId).to.be.undefined;
  expect(finished).to.equal(3);
});
