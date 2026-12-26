import "../yp-file-upload/yp-file-upload.js";
import "@material/web/iconbutton/filled-icon-button.js";
import "@material/web/iconbutton/filled-tonal-icon-button.js";
import { LitElement, html, css, PropertyValues, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element";

import "../yp-survey/yp-simple-html-editor.js";
import { MdFilledTextField } from "@material/web/textfield/filled-text-field";

import "@material/web/tabs/primary-tab.js";
import "@material/web/tabs/tabs.js";
import { MdTabs } from "@material/web/tabs/tabs.js";
import "@material/web/icon/icon.js";
import "@material/web/radio/radio.js";
import "@material/web/textfield/filled-text-field.js";
import { YpGenerateAiImage } from "../common/yp-generate-ai-image.js";

import "../common/yp-generate-ai-image.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { YpConfirmationDialog } from "../yp-dialog-container/yp-confirmation-dialog";

@customElement("yp-admin-html-editor")
export class YpAdminHtmlEditor extends YpBaseElement {
  @property({ type: String })
  content: string = "";

  @property({ type: Array })
  media: Array<YpSimpleGroupMediaData> = [];

  @property({ type: Number })
  selectedTab = 0;

  @state()
  mediaLoaded: { [key: number]: boolean } = {};

  @property({ type: Boolean })
  generatingAiImageInBackground = false;

  @property({ type: Object })
  group!: YpGroupData;

  @property({ type: Number })
  parentCollectionId: number | undefined;

  @property({ type: Number })
  mediaIdToDelete: number | undefined;

  @property({ type: String })
  collectionId: number | string | undefined;

  @property({ type: Boolean })
  hasVideoUpload = false;

  @property({ type: String })
  browserPreviewType: "desktop" | "mobile" = "desktop";

  @property({ type: Array })
  imageIdsUploadedByUser: number[] = [];

  @property({ type: Array })
  videoIdsUploadedByUser: number[] = [];

  private debounceTimer?: number;

  _selectTab(event: CustomEvent) {
    this.selectedTab = (event.currentTarget as MdTabs).activeTabIndex;
  }

  getConfiguration() {
    console.log(
      JSON.stringify({
        content: this.content,
        media: this.media,
      })
    );
    return {
      content: this.content,
      media: this.media,
    };
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener("yp-has-video-upload", () => {
      this.hasVideoUpload = true;
    });
    if (window.appGlobals.hasVideoUpload) this.hasVideoUpload = true;
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeGlobalListener("yp-has-video-upload", () => {
      this.hasVideoUpload = true;
    });
  }

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
          width: 100%;
        }

        .tabsContainer {
          width: 100%;
        }

        md-tabs {
          width: 100%;
          margin-bottom: 16px;
        }

        .previewTypeRadios {
          margin: 16px;
        }

        .deleteMediaButton {
          top: 4px;
          left: 4px;
          position: absolute;
        }

        .insertMediaButton {
          bottom: 4px;
          right: 4px;
          position: absolute;
        }

        .mediaHeader {
          font-size: 20px;
          margin: 24px;
          margin-bottom: 8px;
        }

        .uploadIcon {
          margin-left: 4px;
          margin-right: 4px;
        }

        .videoUploadIcon {
          margin-top: 16px;
        }

        .previewHtml {
          width: 100%;
          height: 100%;
          background-color: var(--md-sys-color-surface);
          color: var(--md-sys-color-on-surface);
          margin-top: 16px;
        }

        .previewHtml[mobile-view] {
          width: 360px;
          max-width: 360px;
          height: 100%;
        }

        .mediaContainer {
          position: relative;
          height: 150px;
          max-height: 150px;
          margin: 16px;
          background-color: var(--md-sys-color-surface-variant);
        }

        .mediaImage,
        .mediaVideo {
          max-width: 100%;
          max-height: 150px;
        }

        md-filled-icon-button {
          margin: 4px;
        }
      `,
    ];
  }

  _generateLogo(event: CustomEvent) {
    event.preventDefault();
    event.stopPropagation();
    this.requestUpdate();
    const generator = this.$$("#aiImageGenerator") as YpGenerateAiImage;
    if (generator) generator.open();
    else this.fire("yp-error", this.t("featureLoadError"));
  }

  override firstUpdated(_changedProperties: PropertyValues) {}

  renderAiImageGenerator() {
    const id = this.collectionId === "new" ? this.parentCollectionId : this.group?.id;
    if (!id) return nothing;
    return html`<yp-generate-ai-image
      id="aiImageGenerator"
      .collectionType="${this.collectionId === "new" ? "community" : "group"}"
      .collectionId=${id}
      generationContext="regularAiImage"
      imageGenerationProfile="regularAiImage"
      disableBackgroundGeneration
      @got-image="${this._gotAiImage}"
    >
    </yp-generate-ai-image>`;
  }

  _setMediaLoaded(id: number, loaded: boolean) {
    this.mediaLoaded = { ...this.mediaLoaded, [id]: loaded };
    this.requestUpdate();
  }

  _logoImageUploaded(event: CustomEvent) {
    var image = JSON.parse(event.detail.xhr.response);
    const uploadedLogoImageId = image.id;
    const url = JSON.parse(image.formats)[0];
    if (url) {
      this.media.push({
        id: uploadedLogoImageId,
        type: "image",
        url: url,
      } as YpSimpleGroupMediaData);
      this.imageIdsUploadedByUser.push(uploadedLogoImageId);
      this.requestUpdate();
      this.contentChanged();
    } else {
      console.error("No image url in response");
    }
  }

  _gotAiImage(event: CustomEvent) {
    const url = event.detail.imageUrl;
    if (url) {
      const uploadedLogoImageId = event.detail.imageId;
      this.media.push({
        id: uploadedLogoImageId,
        type: "image",
        url: url,
      } as YpSimpleGroupMediaData);
      this.imageIdsUploadedByUser.push(uploadedLogoImageId);
      this.requestUpdate();
      this.contentChanged();
    } else {
      console.error("No image url in response");
    }
  }

  _removeHtmlTag(url: string, type: string) {
    if (type === "image") {
      const imgRegex = new RegExp(`<img[^>]+src=["']${url}["'][^>]*>`, "gi");
      this.content = this.content.replace(imgRegex, "");
    } else if (type === "video") {
      const videoRegex = new RegExp(
        `<video[^>]*>\\s*<source[^>]+src=["']${url}["'][^>]*>\\s*</video>`,
        "gi"
      );
      this.content = this.content.replace(videoRegex, "");
    }
    this.contentChanged();
  }

  _videoUploaded(event: CustomEvent) {
    const uploadedVideoId = event.detail.videoId;
    const url = event.detail.detail.videoUrl;
    if (url) {
      this.media.push({
        id: uploadedVideoId,
        type: "video",
        url: url,
      } as YpSimpleGroupMediaData);
      this.videoIdsUploadedByUser.push(uploadedVideoId);
      this.requestUpdate();
      this.contentChanged();
    } else {
      console.error("No video url in response");
    }
  }

  async reallyDeleteCurrentLogoImage() {
    if (this.mediaIdToDelete) {
      await window.adminServerApi.deleteImage(
        this.mediaIdToDelete,
        "group",
        this.collectionId as number,
        this.imageIdsUploadedByUser.includes(this.mediaIdToDelete),
        true
      );
      const mediaItem = this.media.find(
        (media) => media.id === this.mediaIdToDelete
      );
      this._removeHtmlTag(mediaItem!.url, mediaItem!.type);
      this.media = this.media.filter(
        (media) => media.id !== this.mediaIdToDelete
      );
      this.imageIdsUploadedByUser = this.imageIdsUploadedByUser.filter(
        (id) => id !== this.mediaIdToDelete
      );
      this.mediaIdToDelete = undefined;
      this.contentChanged();
    } else {
      console.warn("No image to delete");
    }
  }

  async reallyDeleteCurrentVideo() {
    if (this.mediaIdToDelete) {
      await window.adminServerApi.deleteVideo(
        this.mediaIdToDelete,
        "group",
        this.collectionId as number,
        this.videoIdsUploadedByUser.includes(this.mediaIdToDelete),
        true
      );
      const mediaItem = this.media.find(
        (media) => media.id === this.mediaIdToDelete
      );
      this._removeHtmlTag(mediaItem!.url, mediaItem!.type);
      this.media = this.media.filter(
        (media) => media.id !== this.mediaIdToDelete
      );
      this.videoIdsUploadedByUser = this.videoIdsUploadedByUser.filter(
        (id) => id !== this.mediaIdToDelete
      );
      this.mediaIdToDelete = undefined;
      this.contentChanged();
    } else {
      console.warn("No video to delete");
    }
  }

  deleteCurrentLogoImage() {
    window.appDialogs.getDialogAsync(
      "confirmationDialog",
      (dialog: YpConfirmationDialog) => {
        dialog.open(
          this.t("confirmDeleteLogoImage"),
          this.reallyDeleteCurrentLogoImage.bind(this)
        );
      }
    );
  }

  deleteCurrentVideo() {
    window.appDialogs.getDialogAsync(
      "confirmationDialog",
      (dialog: YpConfirmationDialog) => {
        dialog.open(
          this.t("confirmDeleteVideo"),
          this.reallyDeleteCurrentVideo.bind(this)
        );
      }
    );
  }

  _removeMedia(media: YpSimpleGroupMediaData) {
    this.mediaIdToDelete = media.id;
    if (media.type === "image") {
      this.deleteCurrentLogoImage();
    } else if (media.type === "video") {
      this.deleteCurrentVideo();
    }
    this.debouncedSave();
  }

  renderMedia() {
    return html`
      ${this.renderImageUploadOptions()}

      <div class="layout horizontal wrap">
        ${this.media.map(
          (media) => html`
            ${media.url
              ? html`
                  <div class="mediaContainer">
                    ${media.type === "image"
                      ? html`
                          <img
                            class="mediaImage"
                            src="${media.url}"
                            alt="${this.t("uploadedMedia") || "Uploaded media"}"
                            @load="${() =>
                              this._setMediaLoaded(media.id, true)}"
                            @error="${() =>
                              this._setMediaLoaded(media.id, false)}"
                          />
                        `
                      : media.type === "video"
                      ? html`
                          <video
                            class="mediaVideo"
                            controls
                            @loadedmetadata="${() =>
                              this._setMediaLoaded(media.id, true)}"
                            @error="${() =>
                              this._setMediaLoaded(media.id, false)}"
                          >
                            <source src="${media.url}" type="video/mp4" />
                          </video>
                        `
                      : nothing}
                    <div
                      style="display: ${this.mediaLoaded[media.id]
                        ? "flex"
                        : "none"};"
                    >
                      <md-filled-tonal-icon-button
                        class="deleteMediaButton"
                        @click="${() => this._removeMedia(media)}"
                        title="${this.t("deleteMedia")}"
                        aria-label="${this.t("deleteMedia")}"
                      >
                        <md-icon>delete</md-icon>
                      </md-filled-tonal-icon-button>
                      <md-filled-icon-button
                        class="insertMediaButton"
                        @click="${() => this._insertMediaIntoHtml(media)}"
                        title="${this.t("insertMedia")}"
                        aria-label="${this.t("insertMedia")}"
                      >
                        <md-icon>post_add</md-icon>
                      </md-filled-icon-button>
                    </div>
                  </div>
                `
              : nothing}
          `
        )}
      </div>
    `;
  }

  _insertMediaIntoHtml(media: YpSimpleGroupMediaData) {
    if (media.type === "image") {
      const img = `<img src="${media.url}" alt="" style="width:300px;"/>\n`;
      this.content = img + this.content;
      this.contentChanged();
    } else if (media.type === "video") {
      const video = `<video controls style="width:300px;"><source src="${media.url}" type="video/mp4"/></video>\n`;
      this.content = video + this.content;
      this.contentChanged();
    }
    this.requestUpdate();
  }

  contentChanged() {
    this.fire("configuration-changed");
    this.debouncedSave();
  }

  renderImageUploadOptions() {
    return html`
      <div class="layout vertical logoImagePlaceholder">
        <div class="layout horizontal center-center logoUploadButtons">
          <yp-file-upload
            id="logoImageUpload"
            raised
            hideStatus
            class="uploadIcon"
            useIconButton
            target="/api/images?itemType=group-html-media"
            method="POST"
            buttonIcon="photo_camera"
            .buttonText="${this.t("image.logo.upload")}"
            @success="${this._logoImageUploaded}"
          >
          </yp-file-upload>
          <div class="aiGenerationIconContainer uploadIcon">
            <md-filled-icon-button
              ?hidden="${!this.hasLlm}"
              id="generateButton"
              @click="${this._generateLogo}"
              aria-label="${this.t("generateImage")}"
              ><md-icon>smart_toy</md-icon></md-filled-icon-button
            >
          </div>

          <yp-file-upload
            ?hidden="${!this.hasVideoUpload}"
            id="videoFileUpload"
            raised
            useIconButton
            videoUpload
            autoChooseFirstVideoFrameAsPost
            class="uploadIcon videoUploadIcon"
            method="POST"
            buttonIcon="videocam"
            .buttonText="${this.t("uploadVideo")}"
            @success="${this._videoUploaded}"
          >
          </yp-file-upload>
        </div>
      </div>
    `;
  }

  override render() {
    return html`
      <div class="layout vertical center-center tabsContainer">
        <md-tabs
          @change="${this._selectTab}"
          .activeTabIndex="${this.selectedTab}"
        >
          <md-primary-tab
            >${this.t("simpleHtmlEditor")}
            <md-icon slot="icon">edit_note</md-icon></md-primary-tab
          >
          <md-primary-tab
            >${this.t("editHtmlDirectly")}
            <md-icon slot="icon">html</md-icon></md-primary-tab
          >
          <md-primary-tab
            >${this.t("previewHtml")}
            <md-icon slot="icon">preview</md-icon></md-primary-tab
          >
        </md-tabs>
      </div>

      ${this.selectedTab === 0
        ? html`
            <yp-simple-html-editor
              .value="${this.content}"
              @change="${this.changed}"
            ></yp-simple-html-editor>
          `
        : nothing}
      ${this.selectedTab === 1
        ? html`
            <md-filled-text-field
              data-type="text"
              type="textarea"
              .label="${this.t("editHtmlDirectly")}"
              .value="${this.content}"
              minlength="2"
              @change="${this.changed}"
              rows="14"
              style="width: 100%;--md-filled-field-container-color: var(--md-sys-color-surface);"
            >
            </md-filled-text-field>
          `
        : nothing}
      ${this.selectedTab === 2
        ? html` <div
              hidden
              class="layout vertical center-center previewTypeRadios"
            >
              <label>
                <md-radio
                  name="browserPreviewType"
                  @click="${() => (this.browserPreviewType = "desktop")}"
                  ?checked="${this.browserPreviewType === "desktop"}"
                ></md-radio>
                ${this.t("sendInviteByEmail")}</label
              ><label>
                <md-radio
                  name="browserPreviewType"
                  @click="${() => (this.browserPreviewType = "mobile")}"
                  ?checked="${this.browserPreviewType === "mobile"}"
                ></md-radio
                >${this.t("addUserDirectlyIfExist")}</label
              >
            </div>
            <div
              class="previewHtml"
              ?mobile-view=${this.browserPreviewType === "mobile"}
            >
              ${unsafeHTML(this.content)}
            </div>`
        : nothing}

      <div class="layout horizontal center-center">
        <div class="mediaHeader">${this.t("addMedia")}</div>
      </div>
      ${this.renderMedia()} ${this.renderAiImageGenerator()}
    `;
  }

  changed(event: CustomEvent) {
    if (event.currentTarget) {
      this.content = (event.currentTarget as MdFilledTextField).value;
    } else {
      this.content = event.detail.value;
    }

    this.contentChanged();
  }

  debouncedSave() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      // this.save();
    }, 10000); // Adjust the delay time as needed
  }
}
