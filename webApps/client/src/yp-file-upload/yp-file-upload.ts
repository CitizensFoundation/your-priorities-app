/**
@license
Copyright (c) 2015 Winston Howes. All rights reserved.
Copyright (c) 2016-2021 Citizens Foundation.
This code may only be used under the MIT license found at https://github.com/winhowes/file-upload/blob/master/LICENSE
*/
/**
An element providing a solution to no problem in particular.

Example:

    <file-upload target="/path/to/destination"></file-upload>
*/

import { html, css, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";

import "@material/web/progress/linear-progress.js";
import "@material/web/icon/icon.js";
import "@material/web/iconbutton/outlined-icon-button.js";
import "@material/web/iconbutton/filled-icon-button.js";
import "@material/web/button/outlined-button.js";

//import '../yp-post/yp-posts-list.js';
import "../common/yp-emoji-selector.js";
//import '../yp-post/yp-post-card-add.js';
import "./yp-set-video-cover.js";

import { YpBaseElement } from "../common/yp-base-element.js";
import type { YpMediaRecorder } from "../yp-media-recorder/yp-media-recorder.js";

@customElement("yp-file-upload")
export class YpFileUpload extends YpBaseElement {
  /**
   * `target` is the target url to upload the files to.
   * Additionally by adding "<name>" in your url, it will be replaced by
   * the file name.
   */
  @property({ type: String })
  target = "";

  @property({ type: Number })
  uploadLimitSeconds: number | string | undefined;

  /**
   * `progressHidden` indicates whether or not the progress bar should be hidden.
   */
  @property({ type: Boolean })
  progressHidden = false;

  /**
   * `droppable` indicates whether or not to allow file drop.
   */
  @property({ type: Boolean })
  droppable = false;

  /**
   * `dropText` is the  text to display in the file drop area.
   */
  @property({ type: String })
  dropText = "";

  /**
   * `multi` indicates whether or not to allow multiple files to be uploaded.
   */
  @property({ type: Boolean })
  multi = false;

  @property({ type: Boolean })
  replaceFilesOnSelect = false;

  @property({ type: Boolean })
  autoChooseFirstVideoFrameAsPost = false;

  /**
   * `files` is the list of files to be uploaded
   */
  @property({ type: Array })
  files: Array<YpUploadFileData> = [];

  /**
   * `method` is the http method to be used during upload
   */
  @property({ type: String })
  method = "PUT";

  /**
   * `raised` indicates whether or not the button should be raised
   */
  @property({ type: Boolean })
  raised = false;

  @property({ type: String })
  subText: string | undefined;

  /**
   * `noink` indicates that the button should not have an ink effect
   */
  @property({ type: Boolean })
  noink = false;

  @property({ type: Boolean })
  useIconButton = false;

  /**
   * `headers` is a key value map of header names and values
   */
  @property({ type: Object })
  headers: Record<string, string> = {};

  /**
   * `retryText` is the text for the tooltip to retry an upload
   */
  @property({ type: String })
  retryText = "Retry Upload";

  /**
   * `removeText` is the text for the tooltip to remove an upload
   */
  @property({ type: String })
  removeText = "Remove";

  /**
   * `successText` is the text for the tooltip of a successful upload
   */
  @property({ type: String })
  successText = "Success";

  /**
   * `errorText` is the text to display for a failed upload
   */
  @property({ type: String })
  errorText = "Error uploading file...";

  @property({ type: Boolean })
  noDefaultCoverImage = false;

  /**
   * `shownDropText` indicates whether or not the drop text should be shown
   */
  @property({ type: Boolean })
  shownDropText = false;

  @property({ type: Boolean })
  videoUpload = false;

  @property({ type: Boolean })
  audioUpload = false;

  @property({ type: Boolean })
  coverImageSelected = false;

  @property({ type: Boolean })
  attachmentUpload = false;

  @property({ type: Number })
  currentVideoId: number | undefined;

  @property({ type: Number })
  currentAudioId: number | undefined;

  @property({ type: Number })
  transcodingJobId: number | undefined;

  @property({ type: Boolean })
  transcodingComplete = false;

  @property({ type: Object })
  currentFile: YpUploadFileData | undefined;

  @property({ type: Boolean })
  isPollingForTranscoding = false;

  @property({ type: Boolean })
  indeterminateProgress = false;

  // Indicates whether we used a logged-in (non-group) presign flow; used to pick the matching transcoding endpoint
  @property({ type: Boolean })
  useLoggedInPresign = false;

  @property({ type: String })
  uploadStatus: string | undefined;

  @property({ type: String })
  accept = "image/*";

  @property({ type: Object })
  group: YpGroupData | undefined;

  @property({ type: Boolean })
  capture = false;

  @property({ type: Boolean })
  hideStatus = false;

  @property({ type: String })
  containerType: string | undefined;

  @property({ type: Number })
  selectedVideoCoverIndex = 0;

  @property({ type: String })
  videoAspect: string | undefined;

  @property({ type: Boolean })
  useMainPhotoForVideoCover = false;

  @property({ type: String })
  buttonText = "";

  @property({ type: String })
  buttonIcon = "file_upload";

  static override get styles() {
    return [
      super.styles,
      css`
        .enabled {
          border: 1px dashed #555;
        }

        .uploadLinearProgress {
          margin-top: 4px;
        }

        .hover {
          opacity: 0.7;
          border: 1px dashed #111;
        }

        #UploadBorder {
          vertical-align: middle;
          padding: 8px;
          padding-right: 16px;
          max-height: 200px;
          overflow-y: auto;
          display: inline-block;
        }

        #dropArea {
          text-align: center;
        }

        md-outlined-button {
          margin-bottom: 8px;
        }

        .file {
          padding: 10px 0px;
        }

        .commands {
          float: right;
        }

        .commands md-icon-button {
          cursor: pointer;
          opacity: 0.9;
        }

        .commands md-icon-button:hover {
          opacity: 1;
        }

        [hidden] {
          display: none;
        }

        .error {
          color: var(--md-sys-color-error);
          font-size: 11px;
          margin: 2px 0px -3px;
        }

        [hidden] {
          display: none !important;
        }
        ::slotted(iron-icon) {
          padding-right: 6px;
        }

        .mainContainer {
          width: 100%;
        }

        .mainContainer[has-video] {
          background-color: var(--md-sys-color-surface);
          padding: 16px;
        }

        .removeButton {
          margin-left: 16px;
        }

        .limitInfo {
          margin-top: 0;
          text-align: center;
          font-size: 14px;
        }

        md-outlined-button {
          min-width: 100px;
        }

        .subText {
          font-size: 12px;
          font-style: italic;
        }
      `,
    ];
  }

  override render() {
    return html`
      <div
        class="layout vertical center-center mainContainer"
        ?has-video="${this.currentVideoId != undefined}"
      >
        <div class="layout vertical center-center">
          <div class="layout horizontal center-center">
            ${this.useIconButton
        ? html`
                  <md-filled-icon-button
                    id="button"
                    class="blue"
                    aria-label="${this.buttonText}"
                    @click="${this._fileClick}"
                    ><md-icon
                      >${this.buttonIcon}</md-icon
                    ></md-filled-icon-button
                  >
                `
        : html`
                  <md-outlined-button
                    id="button"
                    class="blue"
                    trailing-icon
                    @click="${this._fileClick}"
                    ><md-icon slot="icon">${this.buttonIcon}</md-icon> ${this
            .buttonText}</md-outlined-button
                  >
                `}
            <md-outlined-icon-button
              .ariaLabel="${this.t("deleteFile")}"
              aria-label="${this.t("deleteFile")}"
              class="removeButton layout self-start"
              @click="${() => this.clear()}"
              ?hidden=${!this.currentFile || !!this.currentVideoId}
              ><md-icon>delete</md-icon></md-outlined-icon-button
            >
          </div>
          <div class="subText" ?hidden="${!this.subText}">${this.subText}</div>
          <div
            ?hidden="${!this.uploadLimitSeconds || this.useIconButton}"
            class="limitInfo layout horizontal center-center"
          >
            <em ?hidden="${this.currentFile != null}"
              >${this.uploadLimitSeconds} ${this.t("seconds")}</em
            >
          </div>
        </div>
        <div id="UploadBorder" ?hidden="${this.hideStatus}">
          ${this.files.map(
              (item) => html`
              <div class="file">
                <div class="name">
                  <span role="status">${this.uploadStatus}</span>
                  <div class="commands">
                    <md-outlined-icon-button
                      title="${this.retryText}"
                      aria-label="${this.retryText}"
                      @click="${() => this.retry(item)}"
                      ?hidden="${!item.error}"
                    >
                      <md-icon>autorenew</md-icon>
                    </md-outlined-icon-button>
                    <md-outlined-icon-button
                      title="${this.removeText}"
                      aria-label="${this.removeText}"
                      @click="${() => this.cancel(item)}"
                      ?hidden="${item.complete}"
                    >
                      <md-icon>cancel</md-icon>
                    </md-outlined-icon-button>
                    <md-icon
                      title="${this.successText}"
                      aria-label="${this.successText}"
                      ?hidden="${!item.complete}"
                      >check_circle</md-icon
                    >
                  </div>
                </div>
                <div class="error" ?hidden="${!item.error}">
                  ${this.errorText}
                </div>
                <div ?hidden="${item.complete}">
                  <md-linear-progress
                    aria-label="${this.uploadStatus || this.t("uploadFile")}"
                    max="100" .value="${item.progress}"
                    class="uploadLinearProgress"
                    ?indeterminate="${this.indeterminateProgress}"
                    .error="${item.error}"
                  ></md-linear-progress>
                </div>
              </div>
            `
            )}
        </div>
      </div>
      <input
        type="file"
        id="fileInput"
        ?capture="${this.capture}"
        @change="${this._fileChange}"
        .accept="${this.accept}"
        hidden
        ?multiple="${this.multi}"
      />
    `;
  }

  /**
   * Fired when a response is received status code 200.
   *
   * @event success
   */
  /**
   * Fired when a response is received other status code.
   *
   * @event error
   */
  /**
   * Fired when a file is about to be uploaded.
   *
   * @event before-upload
   */

  /**
   * Clears the list of files
   */
  clear(skipEvents = false) {
    let abortedUploadCount = 0;
    for (const file of this.files) {
      if (this.stopUpload(file)) abortedUploadCount++;
    }
    this.files = [];
    this._showDropText();
    this.uploadStatus = undefined;
    this.currentVideoId = undefined;
    this.currentAudioId = undefined;
    this.currentFile = undefined;
    this.transcodingJobId = undefined;
    this.indeterminateProgress = false;
    this.transcodingComplete = false;
    this.capture = false;
    this.coverImageSelected = false;
    this.isPollingForTranscoding = false;
    this.useMainPhotoForVideoCover = false;
    this.useLoggedInPresign = false;

    const fileInput = this.$$("#fileInput") as HTMLInputElement;
    if (fileInput) fileInput.value = "";
    for (let index = 0; index < abortedUploadCount; index += 1) {
      this.fire("file-upload-complete");
    }
    if (!skipEvents) {
      if (this.videoUpload) this.fire("success", { detail: { videoUrl: undefined }, videoId: null });
      else if (this.audioUpload)
        this.fire("success", { detail: null, audioId: null });
      else if (this.attachmentUpload && !this.multi) this.fire("attachment-cleared");
    }
  }

  override connectedCallback() {
    super.connectedCallback();
    if (this.raised) {
      this.$$("#button")?.toggleAttribute("raised", true);
    }
    if (this.droppable) {
      this._showDropText();
      this.setupDrop();
    }
    if (this.videoUpload) {
      this.accept = "video/*";
      this.capture = true;
    } else if (this.audioUpload) {
      this.accept = "audio/*";
      this.capture = true;
    }

    if (!this.uploadLimitSeconds && (this.videoUpload || this.audioUpload)) {
      this.uploadLimitSeconds = 600;
    }
  }

  /**
   * A function to set up a drop area for drag-and-drop file uploads
   */
  setupDrop() {
    const uploadBorder = this.$$("#UploadBorder");
    //this.toggleClass('enabled', true, uploadBorder);

    this.ondragover = (e) => {
      e.stopPropagation();
      //this.toggleClass('hover', true, uploadBorder);
      return false;
    };

    this.ondragleave = () => {
      //this.toggleClass('hover', false, uploadBorder);
      return false;
    };

    this.ondrop = (event) => {
      //this.toggleClass('hover', false, uploadBorder);
      event.preventDefault();
      if (event.dataTransfer) {
        const files = this._prepareSelectedFiles(
          Array.from(event.dataTransfer.files) as Array<YpUploadFileData>
        );
        for (const file of files) {
          file.progress = 0;
          file.error = false;
          file.complete = false;
          this.files = [...this.files, file];
          this.uploadFile(file);
        }
      }
    };
  }

  _fileClick() {
    if (this.videoUpload || this.audioUpload) this._openMediaRecorder();
    else this._openFileInput();
  }

  _openFileInput(aspect?: string) {
    if (aspect) this.videoAspect = aspect;
    const input = this.$$("#fileInput") as HTMLInputElement | null;
    if (input) {
      // File selection must still work when capture permission is denied.
      if (this.videoUpload || this.audioUpload) {
        this.capture = false;
        input.removeAttribute("capture");
      }
      input.value = "";
      input.click();
    }
  }

  _openMediaRecorder() {
    window.appGlobals.activity("open", "mediaRecorder");
    window.appDialogs.getMediaRecorderAsync(
      (dialog: YpMediaRecorder) => {
        dialog.open({
          callbackFunction: this._dataFromMediaRecorder.bind(this),
          videoRecording: this.videoUpload,
          audioRecording: this.audioUpload,
          uploadFileFunction: this._openFileInput.bind(this),
          maxLength: this.uploadLimitSeconds || 600,
        });
      }
    );
  }

  _dataFromMediaRecorder(recording: File, aspect?: string) {
    if (aspect) this.videoAspect = aspect;
    const [file] = this._prepareSelectedFiles([recording as YpUploadFileData]);
    file.progress = 0;
    file.error = false;
    file.complete = false;
    this.files = [...this.files, file];
    this.uploadFile(file);
  }

  /**
   * Called whenever the list of selected files changes
   */
  _fileChange(e: { target: { files: Array<YpUploadFileData> } }) {
    const files = this._prepareSelectedFiles(Array.from(e.target.files));
    for (const file of files) {
      file.progress = 0;
      file.error = false;
      file.complete = false;
      this.files = [...this.files, file];
      this.uploadFile(file);
    }
  }

  private _prepareSelectedFiles(files: Array<YpUploadFileData>) {
    if (this.multi || (!this.replaceFilesOnSelect && !this.audioUpload && !this.videoUpload && !this.attachmentUpload)) {
      return files;
    }

    if (!files.length) return [];
    // Clear any completed selection in the editor before the replacement
    // starts, including when the replacement later fails or is cancelled.
    const replacing = this.files.some(file => file.complete && !file.error);
    this.clear(!replacing);
    return files.slice(0, 1);
  }

  private readonly uploads = new Map<YpUploadFileData, AbortController>();

  private stopUpload(file: YpUploadFileData) {
    const controller = this.uploads.get(file);
    if (!controller && (!file.xhr || file.complete || file.error)) return false;
    this.uploads.delete(file);
    controller?.abort();
    file.xhr?.abort();
    return true;
  }

  cancel(file: YpUploadFileData) {
    if (!this.files.includes(file)) return;
    if (this.currentFile === file && !this.multi) {
      this.clear();
      return;
    }
    if (this.stopUpload(file)) this.fire("file-upload-complete");
    this.files = this.files.filter(item => item !== file);
    this._showDropText();
  }

  protected retry(file: YpUploadFileData) {
    if (file.error && this.files.includes(file)) void this.uploadFile(file);
  }

  _showDropText() {
    this.shownDropText = !this.files.length && this.droppable;
  }

  async uploadFile(file: YpUploadFileData) {
    if (this.uploads.has(file)) return;
    const controller = new AbortController();
    const { signal } = controller;
    this.uploads.set(file, controller);
    file.progress = 0;
    file.error = file.complete = false;
    file.xhr = undefined;
    this.fire("file-upload-starting");
    this._showDropText();
    const media = this.videoUpload ? "videos" : this.audioUpload ? "audios" : undefined;
    const kind = this.videoUpload ? "video" : this.audioUpload ? "audio" :
      this.attachmentUpload ? "attachment" : "image";
    const signed = !!media || this.attachmentUpload;
    const group = this.group;
    const aspect = this.videoAspect ?? (window.innerHeight > window.innerWidth ? "portrait" : "landscape");
    const activity = kind + "Upload";
    window.appGlobals.activity("starting", activity);
    this.uploadStatus = this.t(this.attachmentUpload ? "attachmentUpload" :
      this.audioUpload ? "uploadingAudio" : this.videoUpload ? "uploadingVideo" : "uploadingImage");
    this.indeterminateProgress = signed;
    this.transcodingComplete = false;
    this.requestUpdate();

    let target = this.target;
    let mediaId: number | undefined;
    let useLoggedInPresign = !group;
    try {
      if (signed) {
        this.currentFile = file;
        if (!group && !media) throw new Error("Missing attachment group");
        const signedPath = media ? `/api/${media}/createAndGetPreSignedUploadUrlLoggedIn` : undefined;
        const path = media
          ? group ? `/api/${media}/${group.id}/createAndGetPreSignedUploadUrl` : signedPath!
          : `/api/groups/${group!.id}/getPresignedAttachmentURL`;
        const body = this.attachmentUpload ? { filename: file.name, contentType: file.type } : {};
        let response;
        try {
          response = await window.serverApi.createPresignUrl(path, body);
        } catch (error) {
          if (!signedPath || !group || signal.aborted) throw error;
          useLoggedInPresign = true;
          response = await window.serverApi.createPresignUrl(signedPath, body);
        }
        if (signal.aborted) return;
        mediaId = this.videoUpload ? response?.videoId : response?.audioId;
        if (!response?.presignedUrl || (media && !mediaId)) throw new Error("Upload was not authorized");
        target = response.presignedUrl;
        this.useLoggedInPresign = useLoggedInPresign;
        if (this.videoUpload) this.currentVideoId = mediaId;
        if (this.audioUpload) this.currentAudioId = mediaId;
      }

      this.indeterminateProgress = false;
      const xhr = await this.sendFile(file, target, media ? { "Content-Type": kind + "/mp4" } : this.headers, signed);
      if (signal.aborted) return;
      window.appGlobals.activity("complete", activity);

      let success: Record<string, unknown> = this.attachmentUpload ? { xhr, filename: file.name } : { xhr };
      if (media && mediaId) {
        this.indeterminateProgress = true;
        this.uploadStatus = this.t(this.videoUpload ? "transcodingVideo" : "transcodingAudio");
        const options: Record<string, unknown> = this.videoUpload ? { aspect } : {};
        if (group && (this.containerType === "posts" || this.containerType === "points")) {
          const key = `${kind}${this.containerType === "posts" ? "Post" : "Point"}UploadLimitSec`;
          options[key] = group.configuration[key as keyof YpGroupConfiguration];
        }
        const job = await window.serverApi.startTranscoding(media, mediaId, "startTranscodingLoggedIn", options);
        if (signal.aborted) return;
        if (!job?.transcodingJobId) throw new Error("Unable to start transcoding");
        window.appGlobals.activity("start", "mediaTranscoding");
        const detail = await this.waitForTranscoding(media, mediaId, job.transcodingJobId, signal);
        if (signal.aborted) return;
        success = { detail, [this.videoUpload ? "videoId" : "audioId"]: mediaId, useLoggedInPresign };
        this.transcodingComplete = true;
        window.appGlobals.activity("complete", "mediaTranscoding");
      }
      file.complete = true;
      file.progress = 100;
      this.uploadStatus = this.t(this.videoUpload ? "selectCoverImage" : "uploadCompleted");
      this.fire("success", success);
      if (this.videoUpload && this.autoChooseFirstVideoFrameAsPost) this.clear(true);
    } catch (error) {
      if (signal.aborted) return;
      file.error = true;
      this.uploadStatus = this.t("errorUploading");
      this.fire("error", { xhr: file.xhr, error });
      window.appGlobals.activity("error", "mediaUpload");
    } finally {
      if (this.uploads.get(file) === controller) {
        this.uploads.delete(file);
        this.indeterminateProgress = false;
        this.fire("file-upload-complete");
        this.requestUpdate();
      }
    }
  }

  private async waitForTranscoding(media: string, id: number, job: string, signal: AbortSignal) {
    while (!signal.aborted) {
      await new Promise<void>(resolve => {
        const timer = window.setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          resolve();
        }, 1000);
        const cancel = () => { clearTimeout(timer); resolve(); };
        signal.addEventListener("abort", cancel, { once: true });
      });
      if (signal.aborted) return;
      const detail = await window.serverApi.getTranscodingJobStatus(media, id, job);
      if (signal.aborted) return;
      if (detail && !detail.error && !detail.isError) {
        // Both encoder queues omit status until a worker picks up the job.
        if (detail.status === undefined && detail.statusDetail === "") continue;
        if (detail.status === "Complete") return detail;
        const status = typeof detail.status === "string" ? detail.status.trim() : "";
        if (status && !/^(error|failed|cancell?ed)$/i.test(status)) continue;
      }
      throw new Error("Unable to prepare uploaded media");
    }
    return undefined;
  }

  private sendFile(file: YpUploadFileData, target: string, headers: Record<string, string>, signed: boolean) {
    return new Promise<XMLHttpRequest>((resolve, reject) => {
      const xhr = file.xhr = new XMLHttpRequest();
      xhr.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0 && this.uploads.has(file)) {
          file.progress = Math.floor(event.loaded / event.total * 1000) / 10;
          this.requestUpdate();
        }
      };
      xhr.open(signed ? "PUT" : this.method, target.replace("<name>", encodeURIComponent(file.name)), true);
      for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
      xhr.onerror = xhr.onabort = xhr.ontimeout = () => reject(new Error("Upload interrupted"));
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(xhr);
        else reject(new Error(`Upload failed with status ${xhr.status}`));
      };
      if (signed) xhr.send(file);
      else {
        const form = new FormData();
        form.append("file", file, file.name);
        xhr.send(form);
      }
    });
  }

  _setVideoCover(event: CustomEvent) {
    this.selectedVideoCoverIndex = event.detail;
    this.coverImageSelected = true;
  }

  _setDefaultImageAsVideoCover(event: CustomEvent) {
    this.useMainPhotoForVideoCover = event.detail;
    this.coverImageSelected = true;
  }

  override disconnectedCallback() {
    for (const file of this.uploads.keys()) {
      if (this.stopUpload(file)) {
        file.error = true;
        this.fire("file-upload-complete");
      }
    }
    this.indeterminateProgress = false;
    super.disconnectedCallback();
  }
}
