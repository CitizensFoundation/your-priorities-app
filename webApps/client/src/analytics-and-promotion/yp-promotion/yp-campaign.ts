import "@material/web/dialog/dialog.js";
import "@material/web/button/filled-tonal-button.js";
import { css, html, nothing } from "lit";
import { property, customElement, state } from "lit/decorators.js";
import { YpBaseElementWithLogin } from "../../common/yp-base-element-with-login.js";
import type { YpCampaignApi } from "./YpCampaignApi.js";
import type { MdDialog } from "@material/web/dialog/dialog.js";
import type { MdCheckbox } from "@material/web/checkbox/checkbox.js";
import "@material/web/button/elevated-button.js";
import "@material/web/button/text-button.js";
import "@material/web/button/filled-button.js";
import "@material/web/checkbox/checkbox.js";
import "@material/web/iconbutton/icon-button.js";
import "../../common/yp-image.js";

@customElement("yp-campaign")
export class YpCampaign extends YpBaseElementWithLogin {
  @property({ type: String })
  collectionType!: string;

  @property({ type: Number })
  collectionId!: number;

  @property({ type: Object })
  collection: YpCollectionData | undefined;

  @property({ type: Object })
  campaign!: YpCampaignData;

  @property({ type: Object })
  campaignApi!: YpCampaignApi;

  @property({ type: Object })
  mediumToActivate: YpCampaignMediumData | undefined;

  @property({ type: Object })
  mediumToShow: YpCampaignMediumData | undefined;

  @property({ type: Boolean })
  confirmedActive = false;

  @property({ type: Boolean })
  haveCopied = false;

  @state() private copyFailed = false;

  async deleteCampaign() {
    this.fire("deleteCampaign", this.campaign.id);
  }

  static override get styles() {
    return [
      super.styles,
      css`
        md-dialog {
          --mdc-shape-medium: 24px !important;
          --mdc-theme-surface: var(--md-sys-color-surface);
          --mdc-dialog-heading-ink-color: var(--md-sys-color-on-surface);
          --mdc-dialog-box-shadow: none;
        }

        .campaignName {
          font-weight: bold;
          margin-bottom: 16px;
          font-size: 20px;
        }

        .mainContainer {
          width: 960px;
          background-color: var(--md-sys-color-surface-variant);
          color: var(--md-sys-color-on-surface-variant);
          padding: 24px;
          border-radius: 16px;
          margin-top: 16px;
          overflow-y: scroll;
          position: relative;
        }

        @media (max-width: 1100px) {
          .mainContainer {
            width: 100%;
          }
        }

        .mediumCard {
          width: 100px;
          background-color: var(--md-sys-color-secondary-container);
          color: var(--md-sys-color-on-secondary-container);
          margin-right: 8px;
          margin-left: 8px;
          padding: 16px;
          border-radius: 16px;
        }

        .mediumInnerCard {
          width: 100px;
        }

        .disabledCard {
          background-color: var(--md-sys-color-surface-variant) !important;
          color: var(--md-sys-color-on-surface-variant) !important;
        }

        .mediumsContainer {
          height: 200px;
          width: 100%;
        }

        .mediumImage {
          width: 80px;
          height: 80px;
          margin-top: 24px;
          margin-bottom: 24px;
        }

        md-icon-button {
          position: absolute;
          top: 2px;
          right: 2px;
        }

        .mediumActivationImage {
          width: 40px;
          height: 40px;
        }

        .activationInfo {
          font-weight: bold;
          margin-bottom: 24px;
          margin-top: 24px;
        }

        .url {
          font-style: italic;
        }

        .textWithLink {
          background-color: var(--md-sys-color-surface-variant);
          color: var(--md-sys-color-on-surface-variant);
          padding: 16px;
          border-radius: 16px;
          margin-bottom: 24px;
          overflow-wrap: break-word;
        }

        .copyButton {
          margin-bottom: 32px;
        }

        .mediumShowImage {
          margin-bottom: 24px;
        }
      `,
    ];
  }

  get configuration() {
    return this.campaign.configuration;
  }

  getMediumImageUrl(medium: string) {
    switch (medium) {
      case "facebook":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/facebook.png";
      case "adwords":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/adwords.png";
      case "snapchat":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/snapchat.png";
      case "instagram":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/instagram.png";
      case "twitter":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/twitter.png";
      case "youtube":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/youtube.png";
      case "linkedin":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/linkedin.png";
      case "email":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/email.png";
      case "tiktok":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/tiktok.png";
      case "whatsapp":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/whatsapp.png";
      case "other":
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/other.png";
      default:
        return "https://yrpri-eu-direct-assets.s3.eu-west-1.amazonaws.com/SocialMediaImages/other.png";
    }
  }

  async activate(medium: YpCampaignMediumData) {
    this.mediumToActivate = medium;
    this.confirmedActive = false;
    this.haveCopied = this.copyFailed = false;
    await this.updateComplete;
    (this.$$("#activateDialog") as MdDialog).show();
  }

  async showMedium(medium: YpCampaignMediumData) {
    this.mediumToShow = medium;
    this.copyFailed = false;
    await this.updateComplete;
    (this.$$("#showMediumDialog") as MdDialog).show();
  }

  cancelActivation() {
    this.mediumToActivate = undefined;
  }

  reallyActivate() {
    const selected = this.mediumToActivate;
    if (selected && this.haveCopied && this.confirmedActive) {
      if (!this.configuration.mediums.includes(selected)) return this.cancelActivation();
      this.fire("configurationUpdated", {
        campaignId: this.campaign.id,
        medium: selected.utm_medium,
        configuration: {
          ...this.configuration,
          mediums: this.configuration.mediums.map(medium =>
            medium === selected ? { ...medium, active: true } : medium),
        },
      });
      this.mediumToActivate = undefined;
    } else {
      console.error("No medium to activate");
    }
  }

  activeCheckboxChanged(event: CustomEvent) {
    this.confirmedActive = (event.currentTarget as MdCheckbox)!.checked;
  }

  private async copy(text: string, message: string, medium: YpCampaignMediumData) {
    this.copyFailed = false;
    try {
      await navigator.clipboard.writeText(text);
      if (this.mediumToActivate !== medium && this.mediumToShow !== medium) return;
      this.haveCopied = true;
      this.fireGlobal("yp-open-toast", { text: this.t(message) + " " + this.t(medium.utm_medium) });
    } catch {
      this.copyFailed = true;
    }
  }

  copyCurrentTextWithLink(medium: YpCampaignMediumData) {
    return this.copy(`${this.configuration.promotionText} ${medium.finaUrl}`, "promotionWithLinksCopiedToClipboard", medium);
  }

  copyCurrentText(medium: YpCampaignMediumData) {
    return this.copy(this.configuration.promotionText, "promotionTextCopiedToClipboard", medium);
  }

  copyCurrentLink(medium: YpCampaignMediumData) {
    return this.copy(medium.finaUrl!, "promotionLinkCopiedToClipboard", medium);
  }

  closeShowMedium() {
    this.mediumToShow = undefined;
  }

  renderTextWithLink(medium: YpCampaignMediumData) {
    const mediumName = this.t(medium.utm_medium);
    if (["facebook", "twitter", "linkedin"].includes(medium.utm_medium)) {
      return html`
        <div class="textWithLink layout vertical">
          <div>
            ${this.configuration.promotionText}
            <span class="url">${medium.finaUrl}</span>
          </div>
        </div>
        <div class="layout vertical center-center">
          <md-filled-button
            class="copyButton"
            @click="${() => this.copyCurrentTextWithLink(medium)}"
          >${this.t("copyTextAndLinkTo") +
            ` ${mediumName.toUpperCase()}`}</md-filled-button>
          <md-filled-button
            class="copyButton"
            @click="${() => this.copyCurrentLink(medium)}"
          >${this.t("copyLinkTo") + ` ${mediumName.toUpperCase()}`}</md-filled-button>
        </div>
      `;
    } else {
      return html`
        <div class="textWithLink layout vertical">
          <div>${this.configuration.promotionText}</div>
        </div>
        <div class="layout horizontal center-center">
          <md-filled-button
            class="copyButton"
            @click="${() => this.copyCurrentText(medium)}"
          >${this.t("copyTextTo") + ` ${mediumName.toUpperCase()}`}</md-filled-button>
        </div>
        <div class="textWithLink layout vertical">
          <div>
            <span class="url">${medium.finaUrl}</span>
          </div>
        </div>
        <div class="layout horizontal center-center">
          <md-filled-button
            class="copyButton"
            @click="${() => this.copyCurrentLink(medium)}"
          >${this.t("copyLinkTo") + ` ${mediumName.toUpperCase()}`}</md-filled-button>
        </div>
      `;
    }
  }

  renderActivateDialog() {
    let mediumName = this.t(this.mediumToActivate!.utm_medium);

    return html`
      <md-dialog
        id="activateDialog"
        @cancel=${this.cancelActivation}
      >
        <div slot="headline">${this.t("activateMedium")}</div>
        <div class="layout vertical" slot="content">
          <div class="layout horizontal center-center">
            <yp-image
              sizing="cover"
              class="mediumActivationImage"
              .alt="${this.mediumToActivate!.utm_medium}"
              .src="${this.getMediumImageUrl(
                this.mediumToActivate!.utm_medium
              )}"
            >
            </yp-image>
          </div>
          <div class="activationInfo">
            ${this.t("activationInformation_1")} ${mediumName}.
            ${this.t("activationInformation_2")}
          </div>
          ${this.renderTextWithLink(this.mediumToActivate!)}
          ${this.copyFailed ? html`<p role="alert">${this.t("clipboardFailed")}</p>` : nothing}
          <label
            >${this.t("confirmYouHavePastedTheTextAndLink") + ` ${mediumName}`}
            <md-checkbox
              .disabled="${!this.haveCopied}"
              @change="${this.activeCheckboxChanged}"
            ></md-checkbox>
          </label>
        </div>
        <md-text-button
          class="button"
          @click="${this.cancelActivation}"
          slot="actions"
        >${this.t("cancel")}</md-text-button>
        <md-filled-tonal-button
          .disabled="${!this.confirmedActive}"
          class="button okButton"
          @click="${this.reallyActivate}"
          slot="actions"
        >${this.t("activate")}</md-filled-tonal-button>
      </md-dialog>
    `;
  }

  renderShowDialog() {
    return html`
      <md-dialog id="showMediumDialog" @cancel=${this.closeShowMedium}>
        <div slot="headline">${this.t("textAndLinkDetails")}</div>
        <div class="layout vertical" slot="content">
          <div class="layout horizontal center-center">
            <yp-image
              sizing="cover"
              class="mediumActivationImage mediumShowImage"
              .alt="${this.mediumToShow!.utm_medium}"
              .src="${this.getMediumImageUrl(this.mediumToShow!.utm_medium)}"
            >
            </yp-image>
          </div>
          ${this.renderTextWithLink(this.mediumToShow!)}
          ${this.copyFailed ? html`<p role="alert">${this.t("clipboardFailed")}</p>` : nothing}
        </div>
        <md-text-button
          class="button"
          @click="${this.closeShowMedium}"
          slot="actions"
        >${this.t("close")}</md-text-button>
      </md-dialog>
    `;
  }

  renderMedium(medium: YpCampaignMediumData) {
    return html`
      <div class="mediumCard ${medium.active ? "" : "disabledCard"}">
        <div
          class="layout vertical center-center mediumInnerCard ${medium.active
            ? ""
            : "disabledCard"}"
        >
          <div>${this.t(medium.utm_medium)}</div>
          <yp-image
            class="mediumImage"
            sizing="contain"
            .alt="${medium.utm_medium}"
            .src="${this.getMediumImageUrl(medium.utm_medium)}"
          >
          </yp-image>

          ${medium.active
            ? html`
                <md-text-button
                  class="mediumButtons"
                  @click="${() => this.showMedium(medium)}"
                >${this.t("show")}</md-text-button>
              `
            : html`
                <md-elevated-button
                  class="mediumButtons"
                  @click="${() => this.activate(medium)}"
                >${this.t("activate")}</md-elevated-button>
              `}
        </div>
      </div>
    `;
  }

  override render() {
    return html`
      <div class="layout vertical mainContainer">
        <md-icon-button aria-label=${this.t("delete")} @click="${this.deleteCampaign}"
          ><md-icon>delete</md-icon></md-icon-button
        >
        <div class="layout horizontal">
          <div class="campaignName">
            ${this.campaign.configuration.utm_campaign}
          </div>
        </div>
        <div class="layout horizontal mediumsContainer">
          ${this.campaign.configuration.mediums.map((medium) =>
            this.renderMedium(medium)
          )}
        </div>
      </div>
      ${this.mediumToActivate ? this.renderActivateDialog() : nothing}
      ${this.mediumToShow ? this.renderShowDialog() : nothing}
    `;
  }
}
