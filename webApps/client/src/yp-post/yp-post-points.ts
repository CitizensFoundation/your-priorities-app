import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { YpMediaHelpers } from "../common/YpMediaHelpers.js";

import { YpCollection } from "../yp-collection/yp-collection.js";
import { nothing, html, TemplateResult, LitElement, css } from "lit";
import { customElement, property } from "lit/decorators.js";

import "@material/web/progress/linear-progress.js";
//import { Radio } from '@material/md-radio';
import "@material/web/button/filled-button.js";
import "@material/web/textfield/filled-text-field.js";
import "@material/web/radio/radio.js";

import "../yp-file-upload/yp-file-upload.js";
import "../yp-file-upload/yp-file-upload-icon.js";
import "../yp-file-upload/yp-set-video-cover.js";
import "../common/yp-emoji-selector.js";

import { YpFileUpload } from "../yp-file-upload/yp-file-upload.js";
import { YpEmojiSelector } from "../common/yp-emoji-selector.js";
import "../yp-point/yp-point.js";
import { YpFormattingHelpers } from "../common/YpFormattingHelpers.js";
import { YpBaseElementWithLogin } from "../common/yp-base-element-with-login.js";
import { virtualList } from "../common/virtualizer.js";
import { LitVirtualizer } from "@lit-labs/virtualizer";
import { flow } from "@lit-labs/virtualizer/layouts/flow.js";
import { YpMagicText } from "../yp-magic-text/yp-magic-text.js";
import { ifDefined } from "lit/directives/if-defined.js";
import type { MdFilledTextField } from "@material/web/textfield/filled-text-field.js";

//import { YpAutoTranslateDialog } from '../yp-dialog-container/yp-autotranslate-dialog.js';

const pointComposers = ["Up", "Down", "Mobile"] as const;
type PointComposer = typeof pointComposers[number];

@customElement("yp-post-points")
export class YpPostPoints extends YpBaseElementWithLogin {
  @property({ type: Boolean })
  fetchActive = false;

  @property({ type: Boolean })
  isAdmin = false;

  get disableDebate() {
    return YpAccessHelpers.debateDisabled(this.post?.Group?.configuration, this.isAdmin);
  }

  @property({ type: Array })
  points: Array<YpPointData> | undefined;

  @property({ type: Array })
  downPoints: Array<YpPointData> | undefined;

  @property({ type: Array })
  upPoints: Array<YpPointData> | undefined;

  @property({ type: String })
  newPointTextCombined: string | undefined;

  @property({ type: Object })
  post!: YpPostData;

  @property({ type: String })
  labelMobileUpOrDown: string | undefined;

  @property({ type: String })
  labelUp: string | undefined;

  @property({ type: String })
  labelDown: string | undefined;

  @property({ type: String })
  pointUpOrDownSelected: "pointFor" | "pointAgainst" | undefined;

  @property({ type: Object })
  latestPointCreatedAt: Date | undefined;

  @property({ type: Number })
  scrollToId: number | undefined;

  @property({ type: Boolean })
  addPointDisabled = false;

  @property({ type: Number })
  uploadedVideoUpId: number | undefined;
  @property({ type: Number })
  uploadedVideoDownId: number | undefined;
  @property({ type: Number })
  uploadedVideoMobileId: number | undefined;

  @property({ type: Number })
  currentVideoId: number | undefined;

  @property({ type: Number })
  uploadedAudioUpId: number | undefined;

  @property({ type: Number })
  uploadedAudioDownId: number | undefined;

  @property({ type: Number })
  uploadedAudioMobileId: number | undefined;

  @property({ type: Number })
  currentAudioId: number | undefined;

  @property({ type: Boolean })
  videoUploadStartedUp = false;

  @property({ type: Boolean })
  videoUploadStartedDown = false;

  @property({ type: Boolean })
  videoUploadStartedMobile = false;

  @property({ type: Boolean })
  audioUploadStartedUp = false;

  @property({ type: Boolean })
  audioUploadStartedDown = false;

  @property({ type: Boolean })
  audioUploadStartedMobile = false;

  @property({ type: Boolean })
  selectedPointForMobile = false;

  @property({ type: Boolean })
  isAndroid = false;

  @property({ type: String })
  hasCurrentUpVideo: string | undefined;

  @property({ type: String })
  hasCurrentDownVideo: string | undefined;

  @property({ type: String })
  hasCurrentMobileVideo: string | undefined;

  @property({ type: String })
  hasCurrentUpAudio: string | undefined;

  @property({ type: String })
  hasCurrentDownAudio: string | undefined;

  @property({ type: String })
  hasCurrentMobileAudio: string | undefined;

  @property({ type: Array })
  storedPoints: Array<YpPointData> | undefined;

  loadedPointIds: Record<number, boolean> = {};

  loadMoreInProgress = false;

  totalCount: number | undefined;

  storedUpPointsCount = 0;

  storedDownPointsCount = 0;

  noMorePoints = false;

  private pointRequestSerial = 0;
  // A symbol identifies the current read. A failed read is retried on
  // reconnect, without replaying the confirmed submission or replacing drafts.
  private countRequest?: symbol | "retry";
  private detachedCounterPost?: YpPostData;
  private lastRefreshedPointId?: number;
  private changesWhileLoading?: {
    sentPointId?: number;
    initialCount: number;
    added: YpPointData[];
    replacements: Map<number, YpPointData>;
  };

  private get lastSentPointId() {
    return this.post && window.appGlobals.offline?.lastSentPointId?.(this.post.id);
  }

  get textValueUp() {
    if (this.$$("#up_point"))
      return (this.$$("#up_point") as MdFilledTextField).value;
    else return "";
  }

  get textValueDown() {
    if (this.$$("#down_point"))
      return (this.$$("#down_point") as MdFilledTextField).value;
    else return "";
  }

  get textValueMobileUpOrDown() {
    if (this.$$("#mobile_point"))
      return (this.$$("#mobile_point") as MdFilledTextField).value;
    else return "";
  }

  protected override willUpdate(changed: Map<string | number | symbol, unknown>) {
    super.willUpdate(changed);
    // The media query also runs on reconnect, after a cached page may have
    // missed the viewport change. Build the right lists before rendering.
    if (changed.has("wide") && this.storedPoints) this._processStoredPoints();
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);

    if (changedProperties.has("wide")) {
      this._updateEmojiBindings();
    }
    if (changedProperties.has("points")) {
      this._pointsChanged();
    }

    if (changedProperties.has("post")) {
      this._postChanged();
    }

    if (
      changedProperties.has("pointUpOrDownSelected") ||
      changedProperties.has("post")
    ) {
      this._pointUpOrDownSelectedChanged();
    }
  }

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
        }

        .mainPointInput {
          width: 100%;
        }

        md-linear-progress {
          width: 95%;
          margin-top: 64px;
        }

        md-filled-button[has-static-theme] {
          --md-filled-button-container-color: var(
            --md-sys-color-primary-container
          );
          --md-filled-button-label-text-color: var(
            --md-sys-color-on-primary-container
          );
        }

        .happyFace {
          color: var(--yp-sys-color-up);
          --md-icon-size: 48px;
          margin-right: 16px;
          margin-top: -6px;
          margin-left: -4px;
        }

        .sadFace {
          color: var(--yp-sys-color-down);
          --md-icon-size: 48px;
          margin-right: 16px;
          margin-top: -6px;
          margin-left: -4px;
        }

        yp-user-image {
          margin-bottom: 12px;
        }

        .topContainer {
        }

        .main-container {
        }

        .processBar {
          height: 4px;
          margin: 0;
          padding: 0;
        }

        .pointInfo {
          opacity: 0.7;
          font-size: 17px;
          font-weight: 400;
          margin-top: 48px;
          margin-bottom: 32px;
        }

        .pointInfoIcon {
          width: 24px;
          height: 24px;
          padding-left: 4px;
          padding-right: 4px;
          vertical-align: middle;
        }

        .point {
          max-width: 420px;
          margin-right: 32px;
          margin-left: 32px;
        }

        .pointInputMaterial {
        }

        yp-point {
          width: 100%;
          display: block;
          box-sizing: border-box;
        }

        .pointMaterial {
        }

        .thumbIcon {
        }

        .editIcon {
        }

        .addPointFab {
          width: 100%;
          margin-top: 16px;
          margin-bottom: 32px;
        }

        md-filled-text-field[is-up] {
          --md-filled-text-field-container-color: var(
            --md-sys-color-surface-container
          );
          --md-filled-text-field-active-indicator-color: var(--yp-sys-color-up);
          --md-filled-text-field-caret-color: var(
            --yp-sys-color-on-container-up
          );
          --md-filled-field-focus-label-text-color: var(
            --yp-sys-color-on-container-up
          );
          --md-filled-field-focus-active-indicator-color: var(
            --yp-sys-color-up
          );
        }

        md-filled-text-field[is-down] {
          --md-filled-text-field-container-color: var(
            --md-sys-color-surface-container
          );
          --md-filled-text-field-active-indicator-color: var(
            --yp-sys-color-down
          );
          --md-filled-text-field-caret-color: var(
            --yp-sys-color-on-container-down
          );
          --md-filled-field-focus-label-text-color: var(
            --yp-sys-color-on-container-down
          );
          --md-filled-field-focus-active-indicator-color: var(
            --yp-sys-color-down
          );
        }

        .submitButton[is-up] {
          --md-filled-button-container-color: var(--yp-sys-color-up);
          --md-filled-button-label-text-color: var(--yp-sys-color-on-up);
        }

        .submitButton[is-down] {
          --md-filled-button-container-color: var(--yp-sys-color-down);
          --md-filled-button-label-text-color: var(--yp-sys-color-on-down);
        }

        .howToWriteInfoText {
          padding-top: 4px;
        }

        .penContainer {
          margin-top: 42px;
        }

        .upOrDown {
          margin-top: 72px;
        }

        #pointUpOrDownMaterial {
        }

        .mobileFab {
          margin-top: 8px;
        }

        md-outlined-button {
        }

        lit-virtualizer {
          width: 450px;
          height: 80vh;
          overflow: hidden;
        }

        @media (max-width: 985px) {
          .pointInputMaterial {
            width: 100%;
            max-width: 568px;
            font-size: 14px;
            padding-top: 4px;
            margin-top: 0;
          }

          .pointMaterial {
            width: 100%;
            max-width: 600px;
            padding-left: 0;
            padding-right: 0;
          }

          .pointMaterial[is-last-point] {
            margin-bottom: 32px;
          }

          #pointUpOrDownMaterial {
            margin-top: 16px;
          }

          .main-container {
            width: 100%;
          }

          lit-virtualizer {
            width: 100%;
          }

          .point {
            padding-left: 0;
            padding-right: 0;
            width: 100%;
            margin-left: 0;
            margin-right: 0;
            display: flex;
            flex-direction: column;
            align-items: center;
            text-align: center;
            margin-top: 32px;
          }

          .item {
            width: 100%;
          }
        }

        .pointMainHeader {
          font-size: 22px;
          font-weight: 700;
          font-family: var(--md-ref-typeface-brand);
          margin-top: 32px;
          margin-bottom: 32px;
        }

        @media (max-width: 420px) {
          .pointInputMaterial {
            width: 90%;
            max-width: 90%;
          }
        }

        #pointUpMaterialNotUsed {
          border-top: solid 2px;
          border-top-color: var(--master-point-up-color);
        }

        #pointDownMaterialNotUsed {
          border-top: solid 2px;
          border-top-color: var(--master-point-down-color);
        }

        .pointElement {
          margin-bottom: 18px;
        }

        [hidden] {
          display: none !important;
        }

        lit-virtualizer {
          height: 80vh;
        }

        #listMobile[debate-disabled] {
          margin-top: 16px;
        }

        .mainSpinner {
          margin: 32px;
        }

        .uploadNotLoggedIn {
          min-width: 100px;
          margin-bottom: 24px;
        }

        .uploadNotLoggedIn > .icon {
          padding-right: 8px;
        }

        .pointButtons {
          margin-bottom: 4px;
        }

        @media (max-width: 600px) {
          .pointButtons {
            padding: 8px;
          }

          label {
            padding: 8px;
          }
        }

        .bottomDiv {
          margin-bottom: 32px;
        }

        .recordingControls {
          display: flex;
          flex-wrap: wrap;
          justify-content: flex-end;
          gap: 4px;
        }

        .uploadSection,
        .uploadSection yp-file-upload-icon {
          min-width: 0;
          max-width: 100%;
        }

        .uploadSection yp-file-upload-icon {
          display: flex;
          align-items: center;
        }

        .uploadSection yp-file-upload-icon::part(status) {
          position: static;
          margin-top: 0;
          flex-flow: row wrap;
          align-items: center;
          justify-content: flex-end;
          white-space: normal;
          overflow-wrap: anywhere;
        }

        .videoUploadDisclamer {
          font-size: 12px;
          padding: 8px;
          margin-bottom: 4px;
        }

        .videoAttached {
          margin-top: 6px;
          font-size: 13px;
          color: var(--md-sys-color-primary, #1a73e8);
          display: flex;
          align-items: center;
          gap: 6px;
        }

        div[rtl] {
          direction: rtl;
        }
      `,
    ];
  }

  renderAudioUpload(
    type: PointComposer,
    hideAudio: boolean,
    hasCurrentAudio: string | undefined,
    uploadAudioPointHeader: string
  ) {
    return this.post.Group.configuration?.allowPointAudioUploads
      ? html`
          <div ?hidden="${hideAudio}" class="uploadSection">
            <div
              class="layout vertical center-center"
              ?hidden="${!this.isLoggedIn}"
            >
              <yp-file-upload-icon
                simple
                id="audioFileUpload${type}"
                current-file="${ifDefined(hasCurrentAudio)}"
                containerType="points"
                .uploadLimitSeconds="${this.post.Group.configuration
                  .audioPointUploadLimitSec}"
                .group="${this.post.Group}"
                raised
                audioUpload
                buttonIcon="keyboard_voice"
                .buttonText="${uploadAudioPointHeader}"
                method="POST"
                @success=${(event: CustomEvent) => this.setComposerUpload(type, "audio", event.detail.audioId)}
                @file-upload-starting=${() => this.startComposerUpload(type, "audio")}
                @file-upload-complete=${() => { this[`audioUploadStarted${type}`] = false; }}
              >
              </yp-file-upload-icon>
            </div>
            <div class="layout horizontal center-center">
              <md-icon-button
                class="uploadNotLoggedIn"
                ?hidden="${this.isLoggedIn}"
                @click="${this._openLogin}"
                aria-label="${uploadAudioPointHeader}"
                ><md-icon>keyboard_voice</md-icon>
              </md-icon-button>
            </div>
          </div>
        `
      : nothing;
  }

  renderVideoUpload(
    type: PointComposer,
    hideVideo: boolean,
    hasCurrentVideo: string | undefined,
    uploadVideoHeader: string,
    uploadedVideoId: number | undefined
  ) {
    return this.post.Group.configuration?.allowPointVideoUploads
      ? html`
          <div ?hidden="${hideVideo}" class="uploadSection">
            <div
              class="layout vertical center-center self-start"
              ?hidden="${!this.isLoggedIn}"
            >
              <yp-file-upload-icon
                simple
                id="videoFileUpload${type}"
                noDefaultCoverImage
                .uploadLimitSeconds="${this.post.Group.configuration
                  .videoPointUploadLimitSec}"
                .currentFile="${hasCurrentVideo as unknown as YpUploadFileData}"
                containerType="points"
                .group="${this.post.Group}"
                raised
                videoUpload
                method="POST"
                buttonIcon="videocam"
                .buttonText="${uploadVideoHeader}"
                @success=${(event: CustomEvent) => this.setComposerUpload(type, "video", event.detail.videoId)}
                @error="${(event: CustomEvent) => this._videoUploadError(event, type)}"
                @file-upload-starting=${() => this.startComposerUpload(type, "video")}
                @file-upload-complete=${() => { this[`videoUploadStarted${type}`] = false; }}
              >
              </yp-file-upload-icon>
            </div>
            <div
              class="videoUploadDisclamer"
              ?hidden="${!this.post.Group.configuration
                .showVideoUploadDisclaimer || !uploadedVideoId}"
            >
              ${this.t("videoUploadDisclaimer")}
            </div>
            <div class="layout horizontal center-center">
              <md-icon-button
                class="uploadNotLoggedIn"
                ?hidden="${this.isLoggedIn}"
                @click="${this._openLogin}"
                aria-label="${uploadVideoHeader}"
                ><md-icon>videocam</md-icon>
              </md-icon-button>
            </div>
          </div>
        `
      : nothing;
  }

  renderMobilePointSelection() {
    return html` <div class="layout vertical end-justified">
      <div
        class="layout horizontal center-center pointButtons"
        ?hidden="${this.post.Group.configuration?.hidePointAgainst &&
        this.post.Group.configuration?.hidePointFor}"
      >
        <label ?hidden="${this.post.Group.configuration?.hidePointFor}"
          >${this.t("pointForShort")}
          <md-radio
            @click="${() => (this.pointUpOrDownSelected = "pointFor")}"
            ?checked="${this.pointUpOrDownSelected == "pointFor"}"
            id="upRadio"
            name="upOrDown"
          ></md-radio>
        </label>

        <label ?hidden="${this.post.Group.configuration?.hidePointAgainst}"
          >${this.t("pointAgainstShort")}
          <md-radio
            @click="${() => (this.pointUpOrDownSelected = "pointAgainst")}"
            ?checked="${this.pointUpOrDownSelected == "pointAgainst"}"
            id="downRadio"
            name="upOrDown"
          ></md-radio>
        </label>
      </div>
    </div>`;
  }

  renderPointItem(point: YpPointData | undefined, index: number): TemplateResult {
    if (!point) {
      return html``;
    }

    return html`<div class="item layout-horizontal" tabindex="0">
      <div
        id="point${point.id}"
        class="pointMaterial"
        ?is-last-point="${point.isLastPointInList}"
      >
        <yp-point
          .point="${point}"
          .group="${this.post.Group}"
          .post="${this.post}"
        ></yp-point>
      </div>
    </div>`;
  }

  renderHeaderIcon(headerTextType: string) {
    if (this.post.Group.configuration.hidePointForAgainstIcons) {
      return nothing;
    } else if (headerTextType == "alternativePointForHeader") {
      return html` <md-icon class="happyFace">sentiment_satisfied</md-icon> `;
    } else {
      return html` <md-icon class="sadFace">sentiment_dissatisfied</md-icon> `;
    }
  }

  renderPointHeader(
    header: string,
    alternativeHeader: string | undefined,
    headerTextType: string,
    pointsLength: number
  ) {
    const pointsLengthText =
      pointsLength && pointsLength > 0 ? `(${pointsLength})` : "";
    return !alternativeHeader
      ? html`
          <h2
            class="pointMainHeader layout horizontal"
            ?hidden="${this.disableDebate}"
          >
            ${this.renderHeaderIcon(headerTextType)} ${header}
            ${pointsLengthText}
          </h2>
        `
      : html`
          <h3 hidden class="pointMainHeader layout horizontal">
            ${this.renderHeaderIcon(headerTextType)}
            <yp-magic-text
              .contentId="${this.post.Group.id}"
              textOnly
              .content="${alternativeHeader}"
              .contentLanguage="${this.post.Group.language}"
              class="ratingName"
              .postfixText=${` ${pointsLengthText}`}
              textType="${headerTextType}"
            >
            </yp-magic-text>
          </h3>
        `;
  }

  private readonly pointLayout = flow();
  private readonly pointKey = (point: YpPointData) => point.id;

  private uploadInProgress(type: PointComposer) {
    return this[`audioUploadStarted${type}`] || this[`videoUploadStarted${type}`];
  }

  renderPointList(
    type: PointComposer,
    header: string,
    alternativeHeader: string | undefined,
    headerTextType: string,
    label: string | undefined,
    textValue: string,
    hasCurrentVideo: string | undefined,
    uploadVideoHeader: string,
    uploadedVideoId: number | undefined,
    pointFocusFunction: Function,
    hasCurrentAudio: string | undefined,
    uploadAudioPointHeader: string,
    uploadedAudioId: number | undefined,
    addPointFunc: Function,
    points: Array<YpPointData> | undefined,
    mobile = false
  ) {
    // Derive visibility from this draft on every render. Clearing the field
    // restores both recorders without resetting a replacement upload.
    const hasText = !!textValue?.trim();
    const hasVideo = uploadedVideoId != null || !!hasCurrentVideo;
    const hasAudio = uploadedAudioId != null || !!hasCurrentAudio;
    // Keep progress and cancellation accessible even after the user starts typing.
    const uploading = this.uploadInProgress(type);
    const hideText = !uploading && !hasText && (hasVideo || hasAudio);
    const hideVideo = uploading ? !this[`videoUploadStarted${type}`] : hasAudio || (hasText && !hasVideo);
    const hideAudio = uploading ? !this[`audioUploadStarted${type}`] : hasVideo || (hasText && !hasAudio);
    const hasContent = hasText || uploadedVideoId != null || uploadedAudioId != null;
    const missingMobilePointDirection = mobile && !this.hasMobilePointDirectionSelected;

      return html`
        <div class="point">
          ${mobile
            ? nothing
            : this.renderPointHeader(
                header,
                alternativeHeader,
                headerTextType,
                points ? points.length : 0
              )}

          <div
            id="point${type}Material"
            class="pointInputMaterial
                    layout vertical"
            ?hidden="${this.disableDebate}"
          >
            <div class="layout vertical">
              ${window.appUser.user
                ? html`<yp-user-image
                    medium
                    .user="${window.appUser.user}"
                  ></yp-user-image>`
                : nothing}

              <md-filled-text-field
                class="mainPointInput"
                ?is-up="${type == "Up"}"
                ?is-down="${type == "Down"}"
                id="${type.toLowerCase()}_point"
                @focus="${pointFocusFunction}"
                @blur="${this.blurOutlinedTextField}"
                .label="${label || this.t("postPoint")}"
                charCounter
                hasTrailingIcon
                type="textarea"
                rows="6"
                @input="${() => this.requestUpdate()}"
                ?hidden="${hideText}"
                maxrows="6"
                .maxLength="${this.pointMaxLength}"
              >
                <yp-emoji-selector
                  slot="trailing-icon"
                  id="point${type}EmojiSelector"
                  ?hidden="${hideText || this.post.Group.configuration?.hideEmoji}"
                ></yp-emoji-selector>
              </md-filled-text-field>
              <div class="recordingControls">
                ${this.renderVideoUpload(type, hideVideo, hasCurrentVideo, uploadVideoHeader, uploadedVideoId)}
                ${this.renderAudioUpload(type, hideAudio, hasCurrentAudio, uploadAudioPointHeader)}
              </div>
              ${uploadedVideoId
                ? html`<yp-set-video-cover
                    expanded
                    .noDefaultCoverImage="${true}"
                    .videoId="${uploadedVideoId}"
                    style="width: 100%; margin-top: 8px;"
                  ></yp-set-video-cover>`
                : nothing}
            </div>

            ${mobile ? this.renderMobilePointSelection() : nothing}

            <div class="addPointFab layout horizontal center-center">
              <md-filled-button
                ?has-static-theme="${this.hasStaticTheme}"
                class="submitButton"
                ?is-up="${type == "Up"}"
                ?is-down="${type == "Down"}"
                ?hidden="${!hasContent}"
                ?disabled="${this.addPointDisabled || uploading || !hasContent || missingMobilePointDirection}"
                @click="${addPointFunc}"
                >${this.t("postPoint")}</md-filled-button
              >
            </div>
          </div>

          ${points
            ? html`
                <lit-virtualizer
                  id="list${type}"
                  ${virtualList(points, this.renderPointItem.bind(this), this.pointKey)}
                  .layout=${this.pointLayout}
                  @rangeChanged=${this.scrollEvent}
                ></lit-virtualizer>
              `
            : nothing}
        </div>
      `;
  }

  scrollEvent(event: any /*RangeChangedEvent*/) {
    //TODO
  }

  renderTranslationPlaceholders() {
    return html`${!this.post.Group.configuration?.alternativePointForLabel
      ? html`
          <yp-magic-text
            id="alternativePointForLabelId"
            hidden
            contentId="${this.post.Group.id}"
            textOnly
            .content="${this.post.Group.configuration
              ?.alternativePointForLabel}"
            .contentLanguage="${this.post.Group.language}"
            @new-translation="${this._updatePointLabels}"
            textType="alternativePointForLabel"
          >
          </yp-magic-text>
        `
      : nothing}
    ${!this.post.Group.configuration?.alternativePointAgainstLabel
      ? html`
          <yp-magic-text
            id="alternativePointAgainstLabelId"
            hidden
            contentId="${this.post.Group.id}"
            textOnly
            .content="${this.post.Group.configuration
              ?.alternativePointAgainstLabel}"
            .contentLanguage="${this.post.Group.language}"
            @new-translation="${this._updatePointLabels}"
            textType="alternativePointAgainstLabel"
          >
          </yp-magic-text>
        `
      : nothing}`;
  }

  renderPointInfo() {
    return html`
      <div
        class="pointInfo layout vertical center-center"
        ?hidden="${(this.post.Group.configuration?.hidePointAgainst &&
          this.post.Group.configuration?.hidePointFor) ||
        this.disableDebate}"
      >
        <div>
          ${this.t("upvote")}
          <md-icon class="pointInfoIcon">arrow_upward</md-icon> ${this.t(
            "orDownvote"
          )} <md-icon class="pointInfoIcon">arrow_downward</md-icon> ${this.t(
            "pointsByPressingTheArrows"
          )}
        </div>
      </div>
    `;
  }

  override render() {
    if (this.post?.Group?.configuration?.hideDebate) {
      return nothing;
    }
    return html`
      <div class="processBar layout horizontal center-center">
        <md-linear-progress
          indeterminate
          ?hidden="${!this.fetchActive}"
        ></md-linear-progress>
      </div>

      ${this.wideReady
        ? html`
            <div
              ?rtl="${this.rtl}"
              class="layout vertical topContainer"
              ?hidden="${this.fetchActive}"
            >
              ${this.renderPointInfo()}
              <div
                class="main-container layout horizontal ${this.post.Group
                  .configuration?.hidePointAgainst
                  ? "center-center"
                  : ""}"
              >
                ${!this.post.Group.configuration?.hidePointFor
                  ? this.renderPointList(
                      "Up",
                      this.t("pointsFor"),
                      this.post.Group.configuration?.alternativePointForHeader,
                      "alternativePointForHeader",
                      this.labelUp,
                      this.textValueUp,
                      this.hasCurrentUpVideo,
                      this.t("uploadVideoPointFor"),
                      this.uploadedVideoUpId,
                      this.focusUpPoint,
                      this.hasCurrentUpAudio,
                      this.t("uploadAudioPointFor"),
                      this.uploadedAudioUpId,
                      this.addPointUp,
                      this.upPoints
                    )
                  : nothing}
                ${!this.post.Group.configuration?.hidePointAgainst
                  ? this.renderPointList(
                      "Down",
                      this.t("pointsAgainst"),
                      this.post.Group.configuration
                        ?.alternativePointAgainstHeader,
                      "alternativePointAgainstHeader",
                      this.labelDown,
                      this.textValueDown,
                      this.hasCurrentDownVideo,
                      this.t("uploadVideoPointAgainst"),
                      this.uploadedVideoDownId,
                      this.focusDownPoint,
                      this.hasCurrentDownAudio,
                      this.t("uploadAudioPointAgainst"),
                      this.uploadedAudioDownId,
                      this.addPointDown,
                      this.downPoints
                    )
                  : nothing}
              </div>
            </div>
          `
        : nothing}
      ${this.smallReady
        ? html`
            <div ?rtl="${this.rtl}" class="layout vertical center-center">
              ${this.renderPointList(
                "Mobile",
                this.t("pointsForAndAgainst"),
                this.post.Group.configuration?.alternativePointAgainstHeader,
                "alternativePointAgainstHeader",
                this.labelMobileUpOrDown,
                this.textValueMobileUpOrDown,
                this.hasCurrentMobileVideo,
                this.t("uploadVideoPointAgainst"),
                this.uploadedVideoMobileId,
                this.focusMobilePoint,
                this.hasCurrentMobileAudio,
                this.t("uploadAudioPointAgainst"),
                this.uploadedAudioMobileId,
                this.addMobilePointUpOrDown,
                this.points,
                true
              )}
            </div>
          `
        : nothing}
      ${this.renderTranslationPlaceholders()}
    `;
  }

  get hasMobilePointDirectionSelected() {
    return (
      this.pointUpOrDownSelected === "pointFor" ||
      this.pointUpOrDownSelected === "pointAgainst"
    );
  }

  get wideReady() {
    return this.wide && this.post;
  }

  get smallReady() {
    return !this.wide && this.post;
  }

  get pointMaxLength() {
    if (
      this.post &&
      this.post.Group &&
      this.post.Group.configuration &&
      this.post.Group.configuration?.pointCharLimit
    ) {
      return this.post.Group.configuration?.pointCharLimit;
    } else {
      return 500;
    }
  }

  _openLogin() {
    this.fire("yp-open-login");
  }

  private startComposerUpload(type: PointComposer, kind: "audio" | "video") {
    // The composer can retain an ID across a layout change even though
    // the newly mounted uploader has no record of the previous file.
    this.setComposerUpload(type, kind, null);
    this[`${kind}UploadStarted${type}`] = true;
  }

  private setComposerUpload(type: PointComposer, kind: "audio" | "video", id: number | null) {
    if (kind === "audio") this[`uploadedAudio${type}Id`] = id ?? undefined;
    else this[`uploadedVideo${type}Id`] = id ?? undefined;
    // Clearing an uploader can also emit a null ID without an active request.
    if (id == null) this[`${kind}UploadStarted${type}`] = false;
  }

  _videoUploadError(event: CustomEvent, type: PointComposer) {
    console.error("Video upload failed", event.detail);
    this[`videoUploadStarted${type}`] = false;
    if (window.appDialogs && window.appDialogs.getDialogAsync) {
      window.appDialogs.getDialogAsync("masterToast", (toast: any) => {
        toast.labelText = this.t("errorUploading");
        toast.open = true;
      });
    } else {
      this.fire("yp-error", { message: this.t("errorUploading") });
    }
  }

  get mobileScrollOffset() {
    if (!this.wide && this.post) {
      const element = this.$$("#listMobile");
      if (element) {
        let top = element.getBoundingClientRect().top;
        if (top <= 0) {
          top = 800;
        }
        return top;
      } else {
        console.warn("Can't find mobile list element, returning 800");
        return 800;
      }
    } else {
      return 0;
    }
  }

  get listResizeScrollThreshold() {
    if (!this.wide) {
      return 300;
    } else {
      return 300;
    }
  }

  get listPaddingTop() {
    if (this.wide) {
      return 600;
    } else {
      return 500;
    }
  }

  override connectedCallback() {
    super.connectedCallback();
    const ua = navigator.userAgent.toLowerCase();
    const isAndroid = ua.indexOf("android") > -1;
    if (isAndroid) {
      this.isAndroid = true;
    }
    this.addListener("yp-point-deleted", this._pointDeleted);
    this.addListener("yp-update-point-in-list", this._updatePointInLists);
    this.addListener("yp-list-resize", this._listResize);
    this.addGlobalListener("yp-update-points-for-post", this._loadNewPointsIfNeeded);
    // Cached pages miss the live event. A successful ranked snapshot can
    // account for a sent point even if the point itself is outside the page.
    const sentPointId = this.lastSentPointId;
    if (this.hasUpdated && sentPointId && !this.loadedPointIds[sentPointId] &&
        sentPointId !== this.lastRefreshedPointId) {
      if (sentPointId !== this.changesWhileLoading?.sentPointId) void this._getPoints();
    } else if (this.countRequest === "retry" && !this.changesWhileLoading) {
      void this.refreshRankedCount();
    } else if (!this.countRequest && this.detachedCounterPost && this.detachedCounterPost === this.post) {
      // Only republish a cached count if no later confirmation was missed.
      this._processStoredPoints();
      this._updateCounterInfo();
    }
    this.detachedCounterPost = undefined;
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeListener("yp-point-deleted", this._pointDeleted);
    this.removeListener("yp-update-point-in-list", this._updatePointInLists);
    this.removeListener("yp-list-resize", this._listResize);
    this.removeGlobalListener(
      "yp-update-points-for-post",
      this._loadNewPointsIfNeeded
    );
  }

  _listResize() {
    window.scrollBy(0, 200);
  }

  _loadNewPointsIfNeeded = (event: CustomEvent<{ postId: number; point?: YpPointData }>) => {
    const { postId, point } = event.detail;
    if (!this.post || this.post.id !== postId || this.post.Group?.configuration?.hideDebate) return;
    if (point?.id && this.loadedPointIds[point.id]) return;
    if (point?.id && (point.value === 1 || point.value === -1) &&
        (point.content || point.PointRevisions?.length || point.PointVideos?.length || point.PointAudios?.length)) {
      void this._insertNewPoint(point, false);
    } else if (!point) {
      void this._getNewPoints();
    } else {
      // An ID-only confirmation needs a full read.
      void this._getPoints();
    }
  };

  _loadMorePoints() {
    if (!this.loadMoreInProgress && !this.noMorePoints) {
      this.loadMoreInProgress = true;
      if (this.post && this.storedPoints && this.storedPoints.length > 0) {
        this._getMorePoints();
      } else {
        console.warn("Trying to load more points early");
        this.loadMoreInProgress = false;
      }
    }
  }

  _interleaveMorePoints(points: Array<YpPointData>) {
    const upPoints = [];
    const downPoints = [];

    for (let i = 0; i < points.length; i++) {
      if (points[i].value > 0) {
        upPoints.push(points[i]);
      } else if (points[i].value < 0) {
        downPoints.push(points[i]);
      }
    }

    return this.interleaveArrays(upPoints, downPoints);
  }

  async _getMorePoints() {
    this.loadMoreInProgress = false;
    const post = this.post;
    const serial = this.pointRequestSerial;
    const pointsData = (await window.serverApi.getMorePoints(
      post.id,
      this.storedUpPointsCount ? this.storedUpPointsCount : 0,
      this.storedDownPointsCount ? this.storedDownPointsCount : 0
    )) as YpGetPointsResponse;
    if (this.post !== post || serial !== this.pointRequestSerial || !Array.isArray(pointsData?.points)) return;

    this.advancePointCursor(pointsData.points);
    let points = this._preProcessPoints(pointsData.points);
    if (points.length === 0) {
      this.noMorePoints = true;
    }

    let haveAddedPoint = false;
    points = this._interleaveMorePoints(points);
    points.forEach((point) => {
      if (this._addMorePoint(point)) {
        haveAddedPoint = true;
      }
    });

    await this.updateComplete;

    this._listResize();

    if (haveAddedPoint) {
      this._clearScrollTrigger();
    }
  }

  _clearScrollTrigger() {
    //TODO: Get working if needed
    /*
    if (this.$$('#ironScrollThesholdUp'))
      this.$$('#ironScrollThesholdUp').clearTriggers();
    if (this.$$('#ironScrollThesholdDown'))
      this.$$('#ironScrollThesholdDown').clearTriggers();
    if (this.$$('#ironScrollThesholdMobile'))
      this.$$('#ironScrollThesholdMobile').clearTriggers();
      */
  }

  async _getNewPoints() {
    // The ranked page counts every argument, including lower-ranked entries
    // newer than the last one loaded. Only a complete list can use a timestamp.
    if (!this.latestPointCreatedAt || this.storedPoints?.length !== this.totalCount) {
      return this._getPoints();
    }
    const post = this.post;
    const serial = this.pointRequestSerial;
    const points = await window.serverApi.getNewPoints(post.id, this.latestPointCreatedAt);
    if (!this.isConnected || this.post !== post || serial !== this.pointRequestSerial ||
        !Array.isArray(points)) return;
    this.advancePointCursor(points);
    for (const point of points) {
      // The incremental endpoint also returns neutral entries.
      if (point.value === 1 || point.value === -1) void this._insertNewPoint(point, false);
    }
  }

  _pointDeleted() {
    this._getPoints();
  }

  _pointsChanged() {
    if (this.points) {
      this._updateEmojiBindings();
    }
  }

  _updateEmojiBindings() {
    setTimeout(() => {
      if (this.wide) {
        const upPoint = this.$$("#up_point") as HTMLInputElement;
        const downPoint = this.$$("#down_point") as HTMLInputElement;
        const upEmoji = this.$$("#pointUpEmojiSelector") as YpEmojiSelector;
        const downEmoji = this.$$("#pointDownEmojiSelector") as YpEmojiSelector;
        if (upPoint && downPoint && upEmoji && downEmoji) {
          upEmoji.inputTarget = upPoint;
          downEmoji.inputTarget = downPoint;
        } else {
          console.warn("Wide: Can't bind emojis :(");
        }
      } else {
        const upDownPoint = this.$$("#mobile_point") as HTMLInputElement;
        const upDownEmoji = this.$$(
          "#pointMobileEmojiSelector"
        ) as YpEmojiSelector;
        if (upDownPoint && upDownEmoji) {
          upDownEmoji.inputTarget = upDownPoint;
        } else {
          console.warn("Small: Can't bind emojis :(");
        }
      }
    }, 500);
  }

  _pointUpOrDownSelectedChanged() {
    if (this.pointUpOrDownSelected == "pointFor") {
      if (
        this.post &&
        this.post.Group &&
        this.post.Group.configuration &&
        this.post.Group.configuration?.alternativePointForLabel
      ) {
        this.labelMobileUpOrDown =
          this.post.Group.configuration?.alternativePointForLabel;
      } else {
        this.labelMobileUpOrDown = this.t("point.for");
      }
      this.selectedPointForMobile = true;
    } else if (this.pointUpOrDownSelected == "pointAgainst") {
      if (
        this.post &&
        this.post.Group &&
        this.post.Group.configuration &&
        this.post.Group.configuration?.alternativePointAgainstLabel
      ) {
        this.labelMobileUpOrDown =
          this.post.Group.configuration?.alternativePointAgainstLabel;
      } else {
        this.labelMobileUpOrDown = this.t("point.against");
      }
      this.selectedPointForMobile = false;
    } else {
      this.labelMobileUpOrDown = undefined;
      this.selectedPointForMobile = false;
    }
  }

  private clearComposerMedia(type: PointComposer) {
    this[`uploadedVideo${type}Id`] = undefined;
    this[`uploadedAudio${type}Id`] = undefined;
    this[`videoUploadStarted${type}`] = false;
    this[`audioUploadStarted${type}`] = false;
    this[`hasCurrent${type}Video`] = undefined;
    this[`hasCurrent${type}Audio`] = undefined;
    for (const kind of ["video", "audio"]) {
      const upload = this.$$(`#${kind}FileUpload${type}`) as YpFileUpload | null;
      upload?.clear(true);
    }
  }

  private clearSubmittedDraft(type: PointComposer, content: string, videoId?: number, audioId?: number) {
    const field = this.$$(`#${type.toLowerCase()}_point`) as MdFilledTextField | null;
    if (field?.value === content) field.value = "";
    // Leave a new upload alone if the selection changed while saving.
    if ((videoId || audioId) && this[`uploadedVideo${type}Id`] === videoId &&
        this[`uploadedAudio${type}Id`] === audioId) {
      this.clearComposerMedia(type);
    }
  }

  async _getPoints() {
    const postId = this.post?.id;

    if (
      !postId ||
      (this.post &&
        this.post.Group &&
        this.post.Group.configuration &&
        this.post.Group.configuration?.hideDebate)
    ) {
      return;
    }

    const requestSerial = ++this.pointRequestSerial;
    const additions: YpPointData[] = [];
    const replacements = new Map<number, YpPointData>();
    const sentPointId = this.lastSentPointId;
    this.changesWhileLoading = {
      added: additions, replacements, sentPointId, initialCount: this.post.counter_points ?? 0,
    };
    this.fetchActive = true;
    let pointsWithCount: YpGetPointsResponse | void;

    try {
      pointsWithCount = (await window.serverApi.getPoints(
        postId
      )) as YpGetPointsResponse;
    } finally {
      if (requestSerial === this.pointRequestSerial) {
        this.changesWhileLoading = undefined;
        this.fetchActive = false;
      }
    }

    if (requestSerial !== this.pointRequestSerial || this.post?.id !== postId) return;

    // A cached debate can miss the event entirely. Do not let its older
    // read overwrite a live debate's count. Reconnect will fetch a new page.
    const latest = this.lastSentPointId;
    const missed = latest && latest !== sentPointId && !additions.some(point => point.id === latest);
    if (!Array.isArray(pointsWithCount?.points)) {
      if (!missed && (additions.length || this.countRequest === "retry")) void this.refreshRankedCount();
      return;
    }
    if (missed && !pointsWithCount.points.some(point => point.id === latest)) return;

    this.countRequest = undefined;
    this.lastRefreshedPointId = sentPointId;
    // A write can finish after the server took this snapshot.
    const missing = additions.filter(point => !pointsWithCount.points.some(p => p.id === point.id));
    this.loadedPointIds = {};
    this.latestPointCreatedAt = undefined;
    this.advancePointCursor(pointsWithCount.points);
    // A transcript completed after this request began is newer than its snapshot.
    this.storedPoints = this._preProcessPoints([...missing, ...pointsWithCount.points])
      .map(point => replacements.get(point.id) ?? point);
    // A ranked page can omit the confirmed point even when its count includes it.
    const needsCount = missing.length > 0 && pointsWithCount.count > pointsWithCount.points.length;
    if (!needsCount) this.totalCount = Math.max(pointsWithCount.count, this.storedPoints.length);
    this.storedUpPointsCount = 0;
    this.storedDownPointsCount = 0;
    for (const point of this.storedPoints) {
      if (point.value > 0) this.storedUpPointsCount++;
      else if (point.value < 0) this.storedDownPointsCount++;
      this.loadedPointIds[point.id] = true;
    }
    this._processStoredPoints();
    this.removeElementsByClass(this, "inserted-outside-list");
    if (needsCount) void this.refreshRankedCount();
    else this._updateCounterInfo();
    this._scrollPointIntoView();
    this._checkForMultipleLanguages();
  }

  _postChanged() {
    this.pointRequestSerial += 1;
    this.countRequest = undefined;
    this.lastRefreshedPointId = undefined;
    this.changesWhileLoading = undefined;
    this.fetchActive = false;

    // Remove any manually inserted points when the list is updated
    this.points = undefined;
    this.upPoints = undefined;
    this.downPoints = undefined;
    this.latestPointCreatedAt = undefined;
    this.storedPoints = undefined;
    this.currentVideoId = this.currentAudioId = undefined;
    for (const type of pointComposers) this.clearComposerMedia(type);
    this.loadedPointIds = {};
    this.loadMoreInProgress = false;
    this.noMorePoints = false;
    this.totalCount = undefined;

    this.storedUpPointsCount = 0;
    this.storedDownPointsCount = 0;

    if (this.post) {
      if (this.post.Group?.configuration?.hideDebate) return;

      if (
        this.post &&
        this.post.Group &&
        this.post.Group.configuration &&
        this.post.Group.configuration?.alternativePointForLabel
      ) {
        this.labelUp = this.post.Group.configuration?.alternativePointForLabel;
      } else {
        this.labelUp = this.t("point.for");
      }
      if (
        this.post &&
        this.post.Group &&
        this.post.Group.configuration &&
        this.post.Group.configuration?.alternativePointAgainstLabel
      ) {
        this.labelDown =
          this.post.Group.configuration?.alternativePointAgainstLabel;
      } else {
        this.labelDown = this.t("point.against");
      }
    }

    setTimeout(() => {
      this._updatePointLabels();
    });

    this._getPoints();
  }

  removeElementsByClass(rootElement: HTMLElement, className: string) {
    const elements = rootElement.getElementsByClassName(className);
    if (elements) {
      while (elements.length > 0) {
        elements![0].parentNode!.removeChild(elements[0]);
      }
    }
  }

  _updatePointLabels() {
    setTimeout(() => {
      const forLabel = this.$$("#alternativePointForLabelId") as YpMagicText;
      const againstLabel = this.$$(
        "#alternativePointAgainstLabelId"
      ) as YpMagicText;
      if (forLabel && forLabel.finalContent) {
        this.labelUp = forLabel.finalContent;
      }
      if (againstLabel && againstLabel.finalContent) {
        this.labelDown = againstLabel.finalContent;
      }
    });
  }

  _processStoredPoints() {
    if (this.storedPoints && this.storedPoints.length > 0) {
      const upPoints = [];
      const downPoints = [];

      for (let i = 0; i < this.storedPoints.length; i++) {
        if (this.storedPoints[i].value > 0) {
          upPoints.push(this.storedPoints[i]);
        } else if (this.storedPoints[i].value < 0) {
          downPoints.push(this.storedPoints[i]);
        }
      }
      this.upPoints = upPoints;
      this.downPoints = downPoints;
    } else {
      this.upPoints = [];
      this.downPoints = [];
      this.points = [];
    }

    if (!this.wide && this.upPoints && this.downPoints) {
      this.points = this.interleaveArrays(this.upPoints, this.downPoints);
    }
    this._clearScrollTrigger();
  }

  _updatePointInLists({ detail: point }: CustomEvent<YpPointData>) {
    if (!this.loadedPointIds[point.id]) return;
    this.changesWhileLoading?.replacements.set(point.id, point);
    // The child has already updated its editor. Swap the backing records in
    // place so the virtualizer can keep that editor mounted.
    for (const list of [this.storedPoints, this.upPoints, this.downPoints, this.points]) {
      if (!list) continue;
      const index = list.findIndex(item => item.id === point.id);
      if (index !== -1) list[index] = point;
    }
  }

  _checkForMultipleLanguages() {
    if (
      this.upPoints &&
      !localStorage.getItem("dontPromptForAutoTranslation") &&
      !sessionStorage.getItem("dontPromptForAutoTranslation")
    ) {
      let firstLanguage: string;
      let multipleLanguages = false;
      this.upPoints.forEach(function (point) {
        if (point.language && !multipleLanguages) {
          if (!firstLanguage && point.language !== "??") {
            firstLanguage = point.language;
          } else if (
            firstLanguage &&
            firstLanguage !== point.language &&
            point.language !== "??"
          ) {
            multipleLanguages = true;
            console.info(
              "Multiple point languages: " +
                firstLanguage +
                " and " +
                point.language
            );
          }
        }
      });

      if (!multipleLanguages && this.downPoints) {
        this.downPoints.forEach(function (point) {
          if (point.language && !multipleLanguages) {
            if (!firstLanguage && point.language !== "??") {
              firstLanguage = point.language;
            } else if (
              firstLanguage &&
              firstLanguage != point.language &&
              point.language !== "??"
            ) {
              multipleLanguages = true;
              console.info(
                "Multiple point languages: " +
                  firstLanguage +
                  " and " +
                  point.language
              );
            }
          }
        });
      }

      if (multipleLanguages) {
        /*window.appDialogs.getDialogAsync(
          'autoTranslateDialog',
          (dialog: any  YpAutoTranslateDialog) => {
            dialog.openLaterIfAutoTranslationEnabled();
          }
        );*/
      }
    }
  }

  interleaveArrays(arrayA: Array<YpPointData>, arrayB: Array<YpPointData>) {
    const arrs = [arrayA, arrayB];
    const maxLength = Math.max.apply(
      Math,
      arrs.map((arr) => {
        return arr.length;
      })
    );

    const result: Array<YpPointData> = [];

    for (let i = 0; i < maxLength; ++i) {
      arrs.forEach(function (arr) {
        if (arr.length > i) {
          result.push(arr[i]);
        }
      });
    }

    if (
      result.length > 0 &&
      (result.length === this.totalCount ||
        (this.points && this.points.length + result.length === this.totalCount))
    ) {
      result[result.length - 1].isLastPointInList = true;
    }

    return result;
  }

  _scrollPointIntoView() {
    const scrollId = this.scrollToId;
    if (scrollId !== undefined) {
      setTimeout(() => {
        let index = -1;
        let list: LitVirtualizer | undefined;

        if (!this.wide && this.points) {
          index = this.points.findIndex((p) => p.id === scrollId);
          if (index !== -1) {
            list = this.$$("#listMobile") as LitVirtualizer;
          }
        } else if (this.upPoints && this.downPoints) {
          index = this.upPoints.findIndex((p) => p.id === scrollId);
          if (index !== -1) {
            list = this.$$("#listUp") as LitVirtualizer;
          } else {
            index = this.downPoints.findIndex((p) => p.id === scrollId);
            if (index !== -1) {
              list = this.$$("#listDown") as LitVirtualizer;
            }
          }
        }

        if (list && index !== -1) {
          list.scrollToIndex(index);
          setTimeout(() => {
            this.scrollToId = undefined;
          }, 50);
        }
      }, 20);
    }
  }

  // A confirmation can arrive before a notification for an earlier argument.
  // Advance only from server reads, including IDs already inserted locally.
  private advancePointCursor(points: YpPointData[]) {
    for (const point of points) {
      if (!this.latestPointCreatedAt || point.created_at > this.latestPointCreatedAt) {
        this.latestPointCreatedAt = point.created_at;
      }
    }
  }

  _preProcessPoints(points: YpPointData[]) {
    for (const point of points) {
      const revisions = point.PointRevisions;
      point.latestContent = revisions?.[revisions.length - 1]?.content ?? point.latestContent ?? point.content;
    }
    return points;
  }

  _updateCounterInfo() {
    if (!this.post || this.totalCount === undefined) return;
    this.post.counter_points = this.totalCount;
    if (!this.isConnected) {
      this.detachedCounterPost = this.post;
      this.fireGlobal("yp-debate-info", { postId: this.post.id, count: this.totalCount });
      return;
    }
    this.fire("yp-debate-info", {
      postId: this.post.id,
      count: this.totalCount,
      firstPoint: this.wide ? this.upPoints?.[0] ?? this.downPoints?.[0] : this.points?.[0],
    });
  }

  private async refreshRankedCount() {
    // A newer insertion or full page supersedes this read. A detached
    // instance can also miss a confirmation received by another composer.
    const token = this.countRequest = Symbol();
    const sent = this.lastSentPointId;
    const post = this.post;
    const result = await window.serverApi.getPoints(post.id, true).catch(() => undefined);
    if (this.countRequest !== token || this.post !== post) return;
    this.countRequest = undefined;
    const latest = this.lastSentPointId;
    if (latest && latest !== sent && !this.loadedPointIds[latest]) return;
    if (!Number.isSafeInteger(result?.count) || result.count < (this.storedPoints?.length ?? 0)) {
      this.countRequest = "retry";
      window.appGlobals.groupNeedsRefresh = true;
      return;
    }
    this.totalCount = result.count;
    this._updateCounterInfo();
  }

  async _insertNewPoint(point: YpPointData, scroll = true) {
    if (this.loadedPointIds[point.id]) return;
    // A detached composer may already have updated the shared post while
    // this replacement debate was still loading its initial snapshot.
    const previous = this.totalCount ?? this.changesWhileLoading?.initialCount ?? this.post.counter_points ?? 0;
    const incomplete = !!this.countRequest || (this.storedPoints?.length ?? 0) < previous;
    this._preProcessPoints([point]);
    this.loadedPointIds[point.id] = true;
    this.changesWhileLoading?.added.unshift(point);
    this.storedPoints = [point, ...(this.storedPoints ?? [])];
    if (point.value > 0) this.storedUpPointsCount++;
    else this.storedDownPointsCount++;
    // An unseen ID on a partial page can already be included in its total.
    // Show the confirmed point immediately, but never publish a guessed count.
    if (!incomplete) this.totalCount = previous + 1;
    this._processStoredPoints();
    if (!incomplete) this._updateCounterInfo();
    else if (this.changesWhileLoading) this.countRequest = "retry";
    else void this.refreshRankedCount();

    if (!scroll) return;
    const post = this.post;
    await this.updateComplete;
    if (!this.isConnected || this.post !== post) return;
    this.scrollToId = point.id;
    this._scrollPointIntoView();
    setTimeout(() => this._listResize(), 10);
  }

  _addMorePoint(point: YpPointData) {
    let haveAddedPoints = false;
    if (!this.loadedPointIds[point.id]) {
      this.loadedPointIds[point.id] = true;
      haveAddedPoints = true;
      if (this.wide) {
        if (point.value > 0) {
          this.upPoints?.push(point);
        } else if (point.value < 0) {
          this.downPoints?.push(point);
        }
      } else {
        this.points?.push(point);
      }

      this.storedPoints?.push(point);

      if (point.value > 0) {
        this.storedUpPointsCount += 1;
      } else if (point.value < 0) {
        this.storedDownPointsCount += 1;
      }
    }

    return haveAddedPoints;
  }

  _completeNewPointResponse(point: YpPointData) {
    this.addPointDisabled = false;
    if (!point.checkTranscriptFor && window.appGlobals.hasTranscriptSupport === true) {
      if (this.currentVideoId || (point.PointVideos && point.PointVideos.length > 0)) {
        point.checkTranscriptFor = "video";
      } else if (this.currentAudioId || (point.PointAudios && point.PointAudios.length > 0)) {
        point.checkTranscriptFor = "audio";
      }
    }
    console.info("[transcript-debug] completeNewPointResponse", {
      pointId: point.id,
      currentVideoId: this.currentVideoId,
      currentAudioId: this.currentAudioId,
      checkTranscriptFor: point.checkTranscriptFor,
      pointVideoIds: point.PointVideos?.map((video) => video.id),
      pointAudioIds: point.PointAudios?.map((audio) => audio.id),
      hasTranscriptSupport: window.appGlobals.hasTranscriptSupport,
    });
    if (point.value > 0) {
      this.newPointTextCombined =
        this.t("point.forAdded") +
        " " +
        YpFormattingHelpers.truncate(point.content, 21);
    } else {
      this.newPointTextCombined =
        this.t("point.againstAdded") +
        " " +
        YpFormattingHelpers.truncate(point.content, 21);
    }
    void this._insertNewPoint(point, this.isConnected);
    if (point.value > 0) {
      window.appGlobals.activity("completed", "newPointFor");
    } else {
      window.appGlobals.activity("completed", "newPointAgainst");
    }
  }

  addPointUp() {
    this.addPoint(
      this.textValueUp,
      1,
      this.uploadedVideoUpId,
      this.uploadedAudioUpId
    );
    window.appGlobals.activity("add", "pointUp");
  }

  addPointDown() {
    this.addPoint(
      this.textValueDown,
      -1,
      this.uploadedVideoDownId,
      this.uploadedAudioDownId
    );
    window.appGlobals.activity("add", "pointDown");
  }

  addMobilePointUpOrDown() {
    if (this.pointUpOrDownSelected == "pointFor") {
      this.addPoint(
        this.textValueMobileUpOrDown,
        1,
        this.uploadedVideoMobileId,
        this.uploadedAudioMobileId
      );
      window.appGlobals.activity("add", "pointUp");
    } else if (this.pointUpOrDownSelected == "pointAgainst") {
      this.addPoint(
        this.textValueMobileUpOrDown,
        -1,
        this.uploadedVideoMobileId,
        this.uploadedAudioMobileId
      );
      window.appGlobals.activity("add", "pointDown");
    } else {
      return;
    }
  }

  async addPoint(
    content: string,
    value: number,
    videoId: number | undefined,
    audioId: number | undefined
  ) {
    const composer = this.wide ? (value > 0 ? "Up" : "Down") : "Mobile";
    if (this.addPointDisabled || this.uploadInProgress(composer)) return;
    const user = window.appUser;
    if (!user.loggedIn() || !user.user) {
      user.loginForNewPoint(this, { content, value });
      return;
    }
    const owner = user.user.id;
    const post = this.post;
    const { id: postId, group_id: groupId } = post;
    const current = () => post === this.post && post.id === postId &&
      post.group_id === groupId && owner === window.appUser.user?.id;
    const error = (key: string) => {
      if (this.isConnected) this.fireGlobal("yp-open-toast", { text: this.t(key) });
    };
    this.addPointDisabled = true;
    this.currentVideoId = videoId;
    this.currentAudioId = audioId;
    try {
      const fingerprint = await user.getBrowserFingerprintData("point");
      // Only start a write from the active editor. Once sent, reconcile its
      // confirmation even if navigation has put this same editor in the cache.
      if (!this.isConnected || !current() || this.uploadInProgress(composer) ||
          this[`uploadedVideo${composer}Id`] !== videoId || this[`uploadedAudio${composer}Id`] !== audioId) return;
      const body = {
        postId, content, value, ...fingerprint,
        videoId, audioId, appLanguage: this.language,
      };
      if (!navigator.onLine) {
        const saved = window.appGlobals.offline.save({
          kind: "point", targetId: groupId, method: "POST",
          groupName: post.Group?.id === groupId ? post.Group.name : undefined,
          body: JSON.stringify(body), summary: [post.name, content].filter(Boolean).join(" · "),
        }, owner);
        if (!saved) {
          error("pendingSaveFailed");
          return;
        }
        this.clearSubmittedDraft(composer, content, videoId, audioId);
        this.fireGlobal("yp-open-toast", { text: this.t("pendingSaved") });
        return;
      }
      const point = await window.serverApi.addPoint(groupId, body, owner);
      if (owner !== window.appUser.user?.id) return;
      if (!point?.id || point.error || point.isError ||
          (point.post_id != null && Number(point.post_id) !== postId) ||
          (point.group_id != null && Number(point.group_id) !== groupId) ||
          (point.user_id != null && Number(point.user_id) !== owner)) {
        if (current()) error(point?.code === "GROUP_DEBATE_CLOSED" ? "pendingRestricted" : "submissionFailed");
        return;
      }
      if (current()) {
        if (this.isConnected && (videoId || audioId)) window.appGlobals.showSpeechToTextInfoIfNeeded();
        this._completeNewPointResponse(point);
        this.clearSubmittedDraft(composer, content, videoId, audioId);
        this.requestUpdate();
      }
      window.appGlobals.offline.confirmPoint(postId, point);
    } catch {
      if (current()) error("submissionFailed");
    } finally {
      this.currentVideoId = this.currentAudioId = undefined;
      this.addPointDisabled = false;
    }
  }

  focusUpPoint() {
    window.appGlobals.activity("focus", "pointUp");
  }

  focusDownPoint() {
    window.appGlobals.activity("focus", "pointDown");
  }

  focusMobilePoint() {
    window.appGlobals.activity("focus", "mobilePoint");
  }

  focusOutlinedTextField(event: CustomEvent) {
    if (window.innerWidth > 500) {
      //TODO: Get working again
      //event.currentTarget.parentElement.elevation = 2;
    }
  }

  blurOutlinedTextField(event: CustomEvent) {
    //TODO: Get working again
    //event.currentTarget.parentElement.elevation = 1;
  }
}
