import { css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element.js";
import { RecordingSession, recordingFormat, type RecordingOptions, type RecordingAspect } from "./RecordingSession.js";
import "@material/web/button/filled-button.js";
import "@material/web/button/outlined-button.js";
import "@material/web/button/text-button.js";
import "@material/web/icon/icon.js";

type Phase = "closed" | "choose" | "requesting" | "ready" | "recording" | "paused" | "preview" | "error";

@customElement("yp-media-recorder")
export class YpMediaRecorder extends YpBaseElement {
  @state() private phase: Phase = "closed";
  @state() private error?: string;
  @state() private devices: MediaDeviceInfo[] = [];
  @state() private rememberDevice = false;
  @state() videoAspect: RecordingAspect = "landscape";
  @state() recordSecondsLeft = 0;
  @state() recordedData?: File;

  private options?: RecordingOptions;
  private session?: RecordingSession;
  private generation = 0;
  private previewUrl?: string;
  private microphone?: string;
  private camera?: string;

  get videoRecording() { return this.options?.videoRecording === true; }
  get audioRecording() { return this.options?.audioRecording === true; }
  get previewActive() { return this.phase === "preview"; }
  get isRecording() { return this.phase === "recording" || this.phase === "paused"; }
  get mediaStream() { return this.session?.stream; }
  get maxLength() {
    const seconds = this.options?.maxLength;
    return seconds && Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 600;
  }
  private get dialog() { return this.shadowRoot?.querySelector("dialog"); }

  async open(options: RecordingOptions) {
    this.release();
    this.options = options;
    this.phase = "choose";
    this.error = undefined;
    this.recordSecondsLeft = this.maxLength;
    this.videoAspect = window.innerHeight > window.innerWidth ? "portrait" : "landscape";
    this.microphone = this.camera = undefined;
    try {
      this.microphone = localStorage.getItem("selectedAudioDeviceId") || undefined;
      this.camera = localStorage.getItem("selectedVideoDeviceId") || undefined;
    } catch {
      // Remembering a device is optional.
    }
    this.rememberDevice = !!(this.microphone || this.camera);
    const generation = this.generation;
    await this.updateComplete;
    if (generation === this.generation && this.isConnected && !this.dialog?.open) this.dialog?.showModal();
  }

  override disconnectedCallback() {
    this._close();
    super.disconnectedCallback();
  }

  private release() {
    this.generation++;
    this.session?.dispose();
    this.session = undefined;
    for (const media of this.shadowRoot?.querySelectorAll<HTMLMediaElement>("video, audio") ?? []) {
      media.pause();
      media.srcObject = null;
      media.removeAttribute("src");
      media.load();
    }
    if (this.previewUrl) URL.revokeObjectURL(this.previewUrl);
    this.previewUrl = undefined;
    this.recordedData = undefined;
    this.devices = [];
  }

  _close() {
    this.release();
    this.options = undefined;
    this.phase = "closed";
    this.dialog?.close();
  }

  private fail(message: string) {
    this.release();
    this.phase = "error";
    this.error = message;
  }

  private rememberSelection() {
    try {
      for (const [key, id] of [
        ["selectedAudioDeviceId", this.microphone],
        ["selectedVideoDeviceId", this.camera],
      ] as const) {
        if (this.rememberDevice && id) localStorage.setItem(key, id);
        else localStorage.removeItem(key);
      }
    } catch {
      this.rememberDevice = false;
    }
  }

  async setupRecorders() {
    this.release();
    const generation = this.generation;
    const current = () => this.isConnected && generation === this.generation;
    const format = recordingFormat(this.videoRecording);
    if (!format) {
      this.fail("captureUnsupported");
      return;
    }
    this.phase = "requesting";
    this.error = undefined;
    this.recordSecondsLeft = this.maxLength;
    const portrait = this.videoAspect === "portrait";
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: this.microphone ? { deviceId: { ideal: this.microphone } } : true,
        video: this.videoRecording && {
          deviceId: this.camera ? { ideal: this.camera } : undefined,
          width: { ideal: portrait ? 720 : 1280 },
          height: { ideal: portrait ? 1280 : 720 },
          aspectRatio: { ideal: portrait ? 9 / 16 : 16 / 9 },
        },
      });
      if (!current()) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      const session = this.session = new RecordingSession(stream, format, this.maxLength, {
        progress: seconds => this.recordSecondsLeft = seconds,
        failed: () => { if (current()) this.fail("captureFailed"); },
        finished: file => {
          if (!current()) return;
          this.release();
          this.recordedData = file;
          this.previewUrl = URL.createObjectURL(file);
          this.phase = "preview";
        },
      });
      this.microphone = stream.getAudioTracks()[0]?.getSettings().deviceId;
      if (this.videoRecording) this.camera = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (this.rememberDevice) this.rememberSelection();
      this.phase = "ready";
      await this.updateComplete;
      if (!current()) return;
      const video = this.shadowRoot!.querySelector("video");
      if (video) video.srcObject = stream;
      const level = this.shadowRoot!.querySelector("meter");
      if (level) session.monitor(level);
      // Labels are available only after permission. One broken enumeration
      // must not prevent recording with the already granted default device.
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (current()) this.devices = devices;
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop());
      if (!current()) return;
      const name = (error as DOMException)?.name;
      this.fail(name === "NotAllowedError" ? "captureDenied" :
        name === "NotFoundError" ? "noDevicesFound" : "captureFailed");
    }
  }

  private start() {
    if (this.phase !== "ready" || !this.session) return;
    try {
      this.session.start();
      this.phase = "recording";
    } catch {
      this.fail("captureFailed");
    }
  }

  private togglePause() {
    if (!this.isRecording || !this.session) return;
    try {
      this.session.pauseOrResume();
      this.phase = this.session.state === "paused" ? "paused" : "recording";
    } catch {
      this.fail("captureFailed");
    }
  }

  private stop() {
    if (this.isRecording) this.session?.stop();
  }

  private submitRecording() {
    const file = this.recordedData;
    const callback = this.options?.callbackFunction;
    if (!file || !callback) return;
    this._close();
    callback(file, this.videoAspect);
  }

  private uploadFile() {
    const upload = this.options?.uploadFileFunction;
    this._close();
    upload?.(this.videoAspect);
  }

  private deviceMenu(kind: "audioinput" | "videoinput") {
    const devices = this.devices.filter(device => device.kind === kind);
    if (devices.length < 2) return nothing;
    const audio = kind === "audioinput";
    const label = this.t(audio ? "selectAudioDevice" : "selectVideoDevice");
    return html`<label>
      ${label}
      <select @change=${(event: Event) => {
        const value = (event.target as HTMLSelectElement).value;
        if (audio) this.microphone = value;
        else this.camera = value;
        void this.setupRecorders();
      }}>
        ${devices.map((device, index) => html`
          <option .value=${device.deviceId}
            .selected=${device.deviceId === (audio ? this.microphone : this.camera)}>
            ${device.label || label + " " + (index + 1)}
          </option>
        `)}
      </select>
    </label>`;
  }

  private renderSettings() {
    return html`
      ${this.deviceMenu("audioinput")}
      ${this.videoRecording ? this.deviceMenu("videoinput") : nothing}
      ${this.devices.length ? html`
        <label class="remember">
          <input type="checkbox" .checked=${this.rememberDevice}
            @change=${(event: Event) => {
              this.rememberDevice = (event.target as HTMLInputElement).checked;
              this.rememberSelection();
            }}>
          ${this.t("rememberDevice")}
        </label>` : nothing}
    `;
  }

  private renderCapture() {
    return html`
      ${this.videoRecording ? html`
        <video id="videoRecorder" autoplay .muted=${true} playsinline
          aria-label=${this.t("cameraPreview")}></video>` : nothing}
      <meter min="0" max="1" aria-label=${this.t("microphoneLevel")}></meter>
      <div class="timer" role="timer">
        ${this.isRecording ? html`<span class="dot" ?paused=${this.phase === "paused"}></span>` : nothing}
        ${this.recordSecondsLeft} ${this.t("seconds")}
      </div>
      ${this.phase === "ready" ? this.renderSettings() : nothing}
      <div class="actions">
        ${this.isRecording ? html`
          ${this.session?.canPause ? html`
            <md-outlined-button id="pause" @click=${this.togglePause}>
              ${this.t(this.phase === "paused" ? "resumeRecording" : "pauseRecording")}
            </md-outlined-button>` : nothing}
          <md-filled-button id="stop" @click=${this.stop}>
            <md-icon slot="icon">stop</md-icon>${this.t("stop")}
          </md-filled-button>
        ` : html`<md-filled-button id="record" @click=${this.start}>
          <md-icon slot="icon">fiber_manual_record</md-icon>${this.t("record")}
        </md-filled-button>`}
      </div>
    `;
  }

  private renderPreview() {
    return html`
      ${this.videoRecording
        ? html`<video id="videoPreviewer" playsinline controls .src=${this.previewUrl!}
            aria-label=${this.t("recordingPreview")}></video>`
        : html`<audio id="audioPreviewer" controls .src=${this.previewUrl!}
            aria-label=${this.t("recordingPreview")}></audio>`}
      <div class="actions">
        <md-outlined-button id="delete" @click=${this.setupRecorders}>
          ${this.t("recordAgain")}
        </md-outlined-button>
        <md-filled-button id="send" @click=${this.submitRecording}>
          <md-icon slot="icon">upload</md-icon>${this.t("send")}
        </md-filled-button>
      </div>
    `;
  }

  private renderDeviceOptions() {
    const supported = recordingFormat(this.videoRecording);
    return html`
      ${this.videoRecording ? html`
        <label>
          ${this.t("videoFormat")}
          <select id="aspect" @change=${(event: Event) => {
            this.videoAspect = (event.target as HTMLSelectElement).value as RecordingAspect;
          }}>
            <option value="landscape" .selected=${this.videoAspect === "landscape"}>${this.t("videoLandscape")}</option>
            <option value="portrait" .selected=${this.videoAspect === "portrait"}>${this.t("videoPortrait")}</option>
          </select>
        </label>` : nothing}
      ${this.error || !supported
        ? html`<p role="alert">${this.t(this.error ?? "captureUnsupported")}</p>`
        : html`<p>${this.t("recordingLimit")} ${this.maxLength} ${this.t("seconds")}</p>`}
      ${supported ? html`<md-filled-button id="enable" @click=${this.setupRecorders}>
          <md-icon slot="icon">${this.videoRecording ? "videocam" : "mic"}</md-icon>
          ${this.t(this.error ? "retryAction" : this.videoRecording ? "enableCamera" : "enableMicrophone")}
        </md-filled-button>` : nothing}
    `;
  }

  override render() {
    if (this.phase === "closed") return nothing;
    return html`
      <dialog id="dialog" aria-labelledby="recorderTitle" dir=${this.rtl ? "rtl" : "ltr"}
        @cancel=${this._close} @close=${() => { if (!this.dialog?.open) this._close(); }}>
        <h2 id="recorderTitle">${this.t(this.videoRecording ? "videoRecorder" : "voiceRecorder")}</h2>
        <section>
          ${this.previewActive ? this.renderPreview()
            : this.phase === "requesting"
              ? html`<p role="status">${this.t("captureRequesting")}</p>`
              : this.isRecording || this.phase === "ready"
                ? this.renderCapture() : this.renderDeviceOptions()}
        </section>
        <div class="actions">
          ${this.options?.uploadFileFunction && !this.isRecording && !this.previewActive ? html`
            <md-outlined-button id="uploadFile" @click=${this.uploadFile}>
              <md-icon slot="icon">upload_file</md-icon>${this.t("uploadFile")}
            </md-outlined-button>` : nothing}
          <md-text-button id="cancel" @click=${this._close}>${this.t("cancel")}</md-text-button>
        </div>
      </dialog>
    `;
  }

  static override get styles() {
    return [super.styles, css`
      dialog {
        box-sizing: border-box;
        width: min(32rem, calc(100% - 24px));
        max-height: calc(100dvh - 24px);
        overflow: auto;
        padding: clamp(16px, 5vw, 28px);
        border: 0;
        border-radius: 24px;
        background: var(--md-sys-color-surface-container-high, Canvas);
        color: var(--md-sys-color-on-surface, CanvasText);
        overflow-wrap: anywhere;
      }
      dialog::backdrop { background: rgb(0 0 0 / 46%); }
      section, label { display: grid; gap: 12px; min-width: 0; }
      h2 { margin: 0 0 20px; font-size: 1.5rem; line-height: 1.3; }
      p { margin: 0; line-height: 1.5; }
      [role="alert"] { color: var(--md-sys-color-error); }
      label.remember { display: flex; align-items: center; min-height: 44px; }
      input { width: 20px; height: 20px; accent-color: var(--md-sys-color-primary); }
      select {
        width: 100%;
        min-height: 44px;
        padding-inline: 12px;
        font: inherit;
        background: var(--md-sys-color-surface);
        color: inherit;
        border: 1px solid var(--md-sys-color-outline);
        border-radius: 8px;
      }
      .timer { text-align: center; font-variant-numeric: tabular-nums; }
      .dot { display: inline-block; width: 12px; height: 12px; border-radius: 50%; background: var(--md-sys-color-error); }
      .dot[paused] { background: var(--md-sys-color-outline); }
      video, audio, meter { width: 100%; min-width: 0; }
      meter { height: 14px; }
      video { max-height: 42dvh; object-fit: contain; background: black; border-radius: 10px; }
      .actions { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }
      section + .actions { margin-top: 16px; }
    `];
  }
}
