import { css, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { YpBaseElementWithLogin } from "../../common/yp-base-element-with-login.js";
import { YpCollectionHelpers } from "../../common/YpCollectionHelpers.js";
import { YpFormattingHelpers } from "../../common/YpFormattingHelpers.js";
import "../../common/yp-image.js";
import "../../yp-file-upload/yp-file-upload-icon.js";
import type { YpFileUploadIcon } from "../../yp-file-upload/yp-file-upload-icon.js";
import "@material/web/dialog/dialog.js";
import "@material/web/button/filled-tonal-button.js";
import "@material/web/button/text-button.js";
import "@material/web/checkbox/checkbox.js";
import "@material/web/textfield/outlined-text-field.js";
import type { MdCheckbox } from "@material/web/checkbox/checkbox.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { MdDialog } from "@material/web/dialog/dialog.js";

@customElement("yp-new-campaign")
export class YpNewCampaign extends YpBaseElementWithLogin {
  @property({ type: String })
  collectionType!: string;

  @property({ type: Number })
  collectionId!: number | string;

  @property({ type: Object })
  collection: YpCollectionData | undefined;

  @property({ type: Object })
  campaign: YpCampaignData | undefined;

  @property({ type: Boolean })
  previewEnabled = false;

  @property({ type: String })
  uploadedImageUrl: string | undefined;

  @property({ type: String })
  targetAudience: string | undefined;

  @property({ type: String })
  campaignName: string | undefined;

  @property({ type: String })
  promotionText: string | undefined;

  @property({ type: Boolean }) saving = false;
  @property({ type: Boolean }) saveFailed = false;
  @state() private uploadingImage = false;

  static override get styles() {
    return [super.styles, css`
      .campaignForm { display: grid; gap: 1rem; grid-template-columns: minmax(0, 22rem) minmax(8rem, auto); }
      .campaignForm > * { min-width: 0; }
      md-outlined-text-field { width: 100%; margin-top: 1rem; }
      label { display: flex; align-items: center; gap: 0.75rem; min-height: 44px; cursor: pointer; }
      .headerText { font-size: 1.125rem; margin-block: 1rem 0.5rem; }
      .preview { overflow-wrap: anywhere; width: 100%; }
      .linkImage { position: relative; min-height: 48px; }
      .collectionLogoImage { width: 100%; aspect-ratio: 16 / 9; }
      .linkContentPanel {
        background: var(--md-sys-color-secondary-container);
        color: var(--md-sys-color-on-secondary-container);
        padding: 0.875rem;
      }
      .linkTitle { font-weight: 600; margin-bottom: 0.5rem; }
      yp-file-upload-icon { position: absolute; inset-inline-end: 4px; top: 4px; z-index: 1; }
      [role="alert"] { color: var(--md-sys-color-error); }
      @media (max-width: 720px) {
        .campaignForm { grid-template-columns: minmax(0, 1fr); }
        .adMediumsList { display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr)); }
      }
    `];
  }

  open() {
    (this.$$("#newCampaignDialog") as MdDialog).show();
  }

  private get checkboxes() {
    return [...this.shadowRoot!.querySelectorAll<MdCheckbox>("md-checkbox")];
  }

  getMediums() {
    return this.checkboxes.filter(input => input.checked).map(input => input.value);
  }

  inputsChanged() {
    this.campaignName = (this.$$("#campaignName") as MdOutlinedTextField).value;
    this.promotionText = (this.$$("#campaignDescription") as MdOutlinedTextField).value;
    this.previewEnabled = !!(this.getMediums().length && this.campaignName.trim() && this.promotionText.trim());
  }

  private get canSave() {
    return this.previewEnabled && !this.saving && !this.uploadingImage;
  }

  save() {
    if (!this.canSave) return;
    this.fire("save", {
      targetAudience: this.targetAudience,
      promotionText: this.promotionText,
      name: this.campaignName,
      shareImageUrl: this.uploadedImageUrl,
      mediums: this.getMediums(),
    });
    // The manager keeps the draft open until the API confirms the save.
    if (!this.saving) this.close();
  }

  discard() {
    (this.$$("yp-file-upload-icon") as YpFileUploadIcon | null)?.clear(true);
    this.uploadingImage = false;
    (this.$$("#confirmationDialog") as MdDialog | null)?.close();
    this.close();
    this.campaignName = this.promotionText = this.uploadedImageUrl = undefined;
    this.previewEnabled = this.saveFailed = false;
    for (const checkbox of this.checkboxes) checkbox.checked = false;
    for (const field of this.shadowRoot!.querySelectorAll<MdOutlinedTextField>("md-outlined-text-field")) field.value = "";
  }

  close() {
    (this.$$("#newCampaignDialog") as MdDialog | null)?.close();
  }

  cancel() {
    if (this.saving) return;
    if (this.campaignName || this.promotionText || this.uploadingImage || this.uploadedImageUrl || this.getMediums().length) {
      (this.$$("#confirmationDialog") as MdDialog).show();
    } else {
      this.close();
    }
  }

  renderAdMediums() {
    const channels = ["facebook", "twitter", "adwords", "linkedin", "snapchat", "instagram",
      "youtube", "tiktok", "whatsapp", "email", "other"];
    return html`
      <div class="adMediumsList">
        ${channels.map(channel => html`
          <label>
            <md-checkbox .value=${channel} .disabled=${this.saving} @change=${this.inputsChanged}></md-checkbox>
            ${this.t(channel)}
          </label>
        `)}
      </div>
    `;
  }

  renderTextInputs() {
    return html`
      <div class="layout horizontal">
        <div class="layout vertical">
          <md-outlined-text-field
            class="formField"
            id="campaignName"
            .disabled=${this.saving}
            @input="${this.inputsChanged}"
            .label="${this.t("promotionName")}"
          ></md-outlined-text-field>

          <md-outlined-text-field
            id="campaignDescription"
            rows="5"
            type="textarea"
            class="rounded formField"
            label="${this.t("promotionText")}"
            maxlength="280"
            .disabled=${this.saving}
            @input="${this.inputsChanged}"
          >
          </md-outlined-text-field>
        </div>
      </div>
    `;
  }

  imageUploadCompleted(event: CustomEvent) {
    const upload = event.currentTarget as YpFileUploadIcon;
    const xhr = event.detail?.xhr;
    if (!this.uploadingImage || !xhr || upload.files[0]?.xhr !== xhr) return;
    try {
      const formats = JSON.parse(JSON.parse(xhr.response).formats);
      if (!Array.isArray(formats) || typeof formats[0] !== "string" || !formats[0]) {
        throw new Error("Missing campaign image");
      }
      this.uploadedImageUrl = formats[0];
    } catch {
      this.saveFailed = true;
    }
  }

  get collectionImageUrl() {
    return (
      this.uploadedImageUrl ||
      YpCollectionHelpers.logoImagePath(this.collectionType, this.collection!)
    );
  }

  renderPreview() {
    return html`
      <div class="layout vertical center-center">
        <div class="headerText">${this.t("promotionPreview")}</div>
        <div class="preview">
          <div class="previewPromotionText">${this.promotionText}</div>
          <div class="linkImage">
            <yp-file-upload-icon
              target="/api/images?itemType=group-logo"
              method="POST"
              replaceFilesOnSelect
              ?inert=${this.saving}
              @file-upload-starting=${() => { this.uploadingImage = true; }}
              @file-upload-complete=${() => { this.uploadingImage = false; }}
              @error=${(event: Event) => event.stopPropagation()}
              @success="${this.imageUploadCompleted}"
            ></yp-file-upload-icon>
            ${this.collectionImageUrl ? html`<yp-image
              class="collectionLogoImage" sizing="cover" alt=""
              .src=${this.collectionImageUrl}
            ></yp-image>` : nothing}
          </div>
          <div class="linkContentPanel">
            <div class="linkTitle">${this.collection!.name}</div>
            <div class="linkDescription">
              ${YpFormattingHelpers.truncate(
                this.collection!.description || this.collection?.objectives || "",
                150
              )}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  renderConfirmationDialog() {
    return html`
      <md-dialog id="confirmationDialog">
        <div slot="headline">${this.t("discardDraft")}</div>
        <md-text-button @click=${() => (this.$$("#confirmationDialog") as MdDialog).close()}
          class="button"
          slot="actions"
        >${this.t("cancel")}</md-text-button>
        <md-filled-tonal-button
          class="button okButton"
          @click="${this.discard}"
          slot="actions"
        >${this.t("discard")}</md-filled-tonal-button>
      </md-dialog>
    `;
  }

  override render() {
    if (!this.collection) return nothing;
    return html`
      <md-dialog
        id="newCampaignDialog"
        @cancel=${(event: Event) => { event.preventDefault(); this.cancel(); }}
      >
        <div slot="headline">${this.t("newTrackingPromotion")}</div>
        <div class="campaignForm" slot="content">
          <div>
            ${this.saveFailed ? html`<div role="alert">${this.t("generalError")}</div>` : nothing}
            ${this.renderTextInputs()}
            ${this.renderPreview()}
          </div>
          ${this.renderAdMediums()}
        </div>
        <md-text-button
          .disabled=${this.saving}
          class="button"
          @click="${this.cancel}"
          slot="actions"
        >${this.t("cancel")}</md-text-button>
        <md-filled-tonal-button
          .disabled=${!this.canSave}
          class="button okButton"
          @click="${this.save}"
          slot="actions"
        >${this.t("save")}</md-filled-tonal-button>
      </md-dialog>
      ${this.renderConfirmationDialog()}
    `;
  }
}
