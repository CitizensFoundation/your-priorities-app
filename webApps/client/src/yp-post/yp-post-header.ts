import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { shareIdea } from "./idea-link.js";
import { YpMediaHelpers } from "../common/YpMediaHelpers.js";

import { YpCollection } from "../yp-collection/yp-collection.js";
import { nothing, html, TemplateResult, LitElement, css } from "lit";
import { customElement, property } from "lit/decorators.js";

import "@material/web/iconbutton/outlined-icon-button.js";
import "@material/web/iconbutton/filled-tonal-icon-button.js";
import "@material/web/labs/card/outlined-card.js";

//import '../yp-post/yp-posts-list.js';
//import '../yp-post/yp-post-card-add.js';
import "../yp-magic-text/yp-magic-text.js";
import "./yp-post-actions.js";
import "../yp-rating/yp-post-ratings-info.js";

import { YpBaseElement } from "../common/yp-base-element.js";
import { YpFormattingHelpers } from "../common/YpFormattingHelpers.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";
import { YpPostCard } from "./yp-post-card.js";
import { ShadowStyles } from "../common/ShadowStyles.js";
import { YpBaseElementWithLogin } from "../common/yp-base-element-with-login.js";

import "./yp-post-transcript.js";
//import { any /*YpApiActionDialog*/ } from '../yp-api-action-dialog/yp-api-action-dialog.js';
import { YpPostBaseWithAnswers } from "./yp-post-base-with-answers.js";
import { Corner, MdMenu } from "@material/web/menu/menu.js";
import type { YpPostCoverMedia } from "./yp-post-cover-media.js";
import "./yp-post-cover-media.js";

@customElement("yp-post-header")
export class YpPostHeader extends YpPostBaseWithAnswers(
  YpBaseElementWithLogin
) {
  @property({ type: Boolean })
  isAudioCover = false;

  @property({ type: Boolean })
  hideActions = false;

  @property({ type: Boolean })
  transcriptActive = false;

  //TODO: Maybe refactor this if post header is never used with both
  @property({ type: Boolean })
  onlyRenderTopActionBar = false;

  @property({ type: Boolean })
  hideTopActionBar = false;

  @property({ type: Boolean })
  hasNoLeftRightButtons = false;

  @property({ type: Object })
  override post!: YpPostData;

  @property({ type: String })
  postPositionCounter = "";

  //TODO: Make corners on posts card different
  static override get styles() {
    return [
      super.styles,
      ShadowStyles,
      css`
        .innerMediaContainer {
          width: 100%;
          min-width: 0;
          overflow-wrap: anywhere;
        }

        :host {
          display: block;
        }

        .ideaNavigation, .postTools {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          max-width: 100%;
        }
        .postTools { flex-wrap: wrap; justify-content: flex-end; margin-inline-start: auto; }
        .ideaNavigation { margin-inline: auto; }
        .postPositionCounter {
          font-variant-numeric: tabular-nums;
          overflow-wrap: anywhere;
          font-size: 1.125rem;
          font-weight: 400;
          line-height: 33px;
          margin-top: 2px;
          opacity: 0.7;
        }

        .category-icon {
          width: 100px;
          height: 100px;
        }

        .plainPost { max-width: 48rem; margin-inline: auto; }
        .plainPost .postActions { margin-top: 1.25rem; }
        .issueStatus { overflow-wrap: anywhere; }

        yp-post-cover-media {
          width: 420px;
          height: 236px;
        }

        .description {
          font-size: 18px;
          font-weight: 400;
          line-height: 25px;
        }

        .postTitle { margin: 0; font: inherit; overflow-wrap: anywhere; }
        .postHeaderHeading {
          margin: 0;
          padding: 0;
          font: inherit;
          font-size: inherit;
          font-weight: inherit;
          line-height: inherit;
          display: block;
        }

        .postName {
          font-family: var(
            --md-ref-typeface-brand
          ); /*var(--md-sys-typescale-title-medium-font);*/
          font-size: var(--md-sys-typescale-title-medium-size, 36px);
          font-weight: var(--md-sys-typescale-title-medium-weight, 700);
          line-height: var(--md-sys-typescale-title-medium-line-height, 48px);
          text-align: start;
          margin-bottom: 16px;
        }

        @media (max-width: 600px) {
          .postName {
            font-size: var(--md-sys-typescale-title-medium-size, 26px);
            font-weight: var(--md-sys-typescale-title-medium-weight, 700);
            line-height: var(--md-sys-typescale-title-medium-line-height, 32px);
            margin-top: 16px;
            margin-bottom: 16px;
            padding-left: 8px;
            padding-right: 8px;
          }

          .container {
            padding-left: 16px;
            padding-right: 16px;
          }
        }

        .actionBar {
          padding-inline: 0.5rem;
          flex-wrap: wrap;
          align-items: center;
          row-gap: 0.75rem;
          margin-bottom: 28px;
        }

        @media (max-width: 960px) {
          .actionBar { margin-bottom: 1rem; }
          .ideaNavigation { margin-inline: 0; }
        }

        .userInfo {
          margin-bottom: 16px;
        }

        .mediaContainer {
          align-self: flex-start;
          width: 100%;
        }

        .customRatings {
          flex: 1;
          min-width: 0;
        }

        .coverContainer {
          margin-inline-end: 24px;
          margin-bottom: 40px;
        }

        @media (max-width: 960px) {
          .description[has-custom-ratings] {
            padding-bottom: 18px;
          }


          .postCard {
            width: 100%;
          }

          yp-post-cover-media {
            width: 409px;
            height: 225px;
          }

          .coverContainer {
            margin-inline-end: 0;
            width: 100%;
          }

        }

        @media (max-width: 800px) {
          :host {
            width: 100%;
          }

          yp-post-cover-media {
            width: 409px;
            height: 225px;
          }
        }

        @media (max-width: 430px) {
          :host {
            width: 100%;
          }

          .coverContainer {
            margin-inline-end: 0;
          }

          .postCard {
            width: 100% !important;
          }

          yp-post-cover-media {
            height: calc(92vw * 9 / 16);
            width: 92vw;
          }

          .headerTopLevel {
            width: 100%;
          }

          .description {
            padding-bottom: 8px;
          }
        }

        @media (max-width: 375px) {
          yp-post-cover-media[header-mode] {
            height: 207px;
          }
          yp-post-cover-media[audio-cover] {
            height: 80px;
          }
        }

        @media (max-width: 360px) {
          yp-post-cover-media[header-mode] {
            height: 200px;
          }
          yp-post-cover-media[audio-cover] {
            height: 90px;
          }
        }

        @media (max-width: 320px) {
          yp-post-cover-media[header-mode] {
            height: 180px;
          }
          yp-post-cover-media[audio-cover] {
            height: 90px;
          }
        }

        @media (max-width: 960px) {
          .postWithMedia { flex-wrap: wrap; }
          .innerMediaContainer {
            box-sizing: border-box;
            padding-inline: var(--yp-page-inset, 1rem);
            min-width: 0;
            overflow-wrap: anywhere;
          }
          .coverContainer yp-post-cover-media {
            display: block;
            width: 100%;
            height: auto;
            aspect-ratio: 16 / 9;
          }
        }

        @media (min-width: 960px) {
          yp-post-cover-media[has-transcript][audio-cover] {
            margin-bottom: 16px;
          }
        }

        [hidden] {
          display: none !important;
        }
      `,
    ];
  }

  renderPostInformation() {
    return html`
      <div class="infoContainer">
        ${!this.post.public_data?.structuredAnswersJson
          ? html`
              <yp-magic-text
                id="description"
                textType="postContent"
                .contentLanguage="${this.post.language}"
                content="${this.post.description}"
                ?noUserInfo="${!this.post.Group.configuration
                  ?.showWhoPostedPosts}"
                .structuredQuestionsConfig="${this.post.Group.configuration
                  ?.structuredQuestions}"
                ?hasCustomRatings="${this.post.Group.configuration
                  ?.customRatings}"
                ?simpleFormat="${this.post.Group.configuration
                  ?.descriptionSimpleFormat}"
                .contentId="${this.post.id}"
                class="description"
                .truncate="${this.post.Group.configuration
                  ?.descriptionTruncateAmount}"
                .moreText="${this.t("readMore")}"
                .closeDialogText="${this.t("close")}"
              >
              </yp-magic-text>
            `
          : html`
              <yp-magic-text
                id="description"
                textType="postContent"
                .contentLanguage="${this.post.language}"
                .content="${this.structuredAnswersFormatted}"
                ?noUserInfo="${!this.post.Group.configuration
                  ?.showWhoPostedPosts}"
                simpleFormat
                disableTranslation
                .contentId="${this.post.id}"
                class="description"
                .truncate="${this.post.Group.configuration
                  .descriptionTruncateAmount || 500}"
                .moreText="${this.t("readMore")}"
                .closeDialogText="${this.t("close")}"
              >
              </yp-magic-text>
            `}
        ${this.post.public_data?.law_issue?.issueStatus
          ? html`<p class="issueStatus">${this.post.public_data.law_issue.issueStatus}</p>` : nothing}
      </div>
    `;
  }

  renderMenu() {
    if (this.hasPostAccess) {
      return html`
        <div style="position: relative;" class="moreVert">
          <md-filled-tonal-icon-button
            id="menuAnchor"
            type="button"
            class="topActionButton"
            @click="${this._openPostMenu}"
            title="${this.t("openPostMenu")}"
            aria-label="${this.t("openPostMenu")}"
            ><md-icon>more_vert</md-icon>
          </md-filled-tonal-icon-button>
          <md-menu
            id="actionMenu"
            positioning="popover"
            .menuCorner="${Corner.START_START}"
            anchor="menuAnchor"
            aria-labelledby="menuAnchor"
          >
            <md-menu-item @click="${this._openEdit}" hidden>
              ${this.t("post.edit")}
            </md-menu-item>
            <md-menu-item
              @click="${this._openMovePost}"
              hidden
            >
              ${this.t("post.move")}
            </md-menu-item>
            <md-menu-item
              @click="${this._openPostStatusChange}"
              hidden
            >
              ${this.t("post.statusChange")}
            </md-menu-item>
            <md-menu-item
              @click="${this._openPostStatusChangeNoEmails}"
              hidden
            >
              ${this.t("post.statusChangeNoEmails")}
            </md-menu-item>
            <md-menu-item @click="${this._openDelete}">
              ${this.t("post.delete")}
            </md-menu-item>
            <md-menu-item
              @click="${this._openAnonymizeContent}"
              ?hidden="${!YpAccessHelpers.checkPostAdminOnlyAccess(this.post)}"
            >
              ${this.t("anonymizePostAndContent")}
            </md-menu-item>
            <md-menu-item
              @click="${this._openDeleteContent}"
              ?hidden="${!YpAccessHelpers.checkPostAdminOnlyAccess(this.post)}"
            >
              ${this.t("deletePostContent")}
            </md-menu-item>

            <md-menu-item hidden @click="${this._openReport}">
              ${this.t("post.report")}
            </md-menu-item>
          </md-menu>
        </div>
      `;
    } else {
      return nothing;
    }
  }

  renderActions() {
    return html`${this.post.Group.configuration?.customRatings?.length
      ? html`
          <yp-post-ratings-info
            class="customRatings"
            .post="${this.post}"
          ></yp-post-ratings-info>
        `
      : !this.hideActions
      ? html`
          <yp-post-actions
            ?hidden="${this.hideActions}"
            hideDebate
            headerMode
            elevation="-1"
            forceShowDebate
            floating
            class="postActions"
            .post="${this.post}"
          ></yp-post-actions>
        `
      : nothing} `;
  }

  renderName() {
    return html`<yp-magic-text
      class="postName"
      textType="postName"
      .contentLanguage="${this.post.language}"
      .content="${this.post.name}"
      .contentId="${this.post.id}"
    >
    </yp-magic-text>`;
  }

  renderUser() {
    return html`<div class="layout horizontal userInfo">
      <yp-user-with-organization
        class="userWithOrg"
        mediumImage
        .user="${this.post.User}"
      ></yp-user-with-organization>
    </div>`;
  }

  renderCoverMedia() {
    return html` <div class="layout vertical center-center coverContainer">
      <yp-post-cover-media
        .topLeftRadius=${true}
        .showVideo=${true}
        .showAudio=${true}
        ?hasTranscript="${this.post.public_data?.transcript?.text}"
        .altTag="${this.post.name}"
        ?audio-cover="${this.isAudioCover}"
        headerMode
        .post="${this.post}"
      >
      </yp-post-cover-media>
      ${this.transcriptActive
        ? html` <yp-post-transcript .post="${this.post}"></yp-post-transcript> `
        : nothing}
    </div>`;
  }

  renderClose() {
    return html`<md-filled-tonal-icon-button
      ?hidden="${!this.wide}"
      @click="${() => YpNavHelpers.redirectTo("/group/" + this.post.group_id)}"
      title="${this.t("close")}"
      aria-label="${this.t("close")}"
      ><md-icon
        >${this.hasNoLeftRightButtons ? "arrow_upward" : "close"}</md-icon
      >
    </md-filled-tonal-icon-button>`;
  }

  renderTopActionButtons() {
    return html`
      ${this.hasPostAccess
        ? html`
            <md-filled-tonal-icon-button
              type="button"
              class="topActionButton"
              @click="${this._openEdit}"
              title="${this.t("openEdit")}"
              aria-label="${this.t("openEdit")}"
              ><md-icon>edit</md-icon>
            </md-filled-tonal-icon-button>
          `
        : nothing}
      <md-filled-tonal-icon-button
        type="button"
        class="topActionButton"
        @click="${this._openReport}"
        title="${this.t("post.report")}"
        aria-label="${this.t("post.report")}"
        ><md-icon>report</md-icon>
      </md-filled-tonal-icon-button>
      <md-filled-tonal-icon-button
        type="button"
        ?hidden="${this.post.Group.configuration?.hideSharing}"
        class="topActionButton"
        @click="${this._shareTap}"
        title="${this.t("post.share")}"
        aria-label="${this.t("post.share")}"
        ><md-icon>share</md-icon>
      </md-filled-tonal-icon-button>
    `;
  }

  private renderBody() {
    const { cover_media_type: media, Category, Group, location } = this.post;
    const hasCover = (media && media !== "none") || Category ||
      Group.configuration?.uploadedDefaultPostImageId || this.transcriptActive ||
      (location && Number.isFinite(location.latitude) && Number.isFinite(location.longitude));
    const text = html`<div class="layout vertical innerMediaContainer">
      <h1 class="postTitle">${this.renderName()}</h1>
      ${this.renderPostInformation()}
    </div>`;
    return html`
      ${Group.configuration?.showWhoPostedPosts ? this.renderUser() : nothing}
      ${hasCover ? html`
        <div class="layout horizontal postWithMedia">
          <div class="layout vertical center-center mediaContainer">
            ${this.renderCoverMedia()} ${this.renderActions()}
          </div>
          ${text}
        </div>` : html`
        <div class="layout vertical center-center plainPost">
          ${text} ${this.renderActions()}
        </div>`}
    `;
  }

  override render() {
    return html`
      <div class="layout vertical postHeaderHeading">
        ${!this.hideTopActionBar ? html`
          <div class="layout horizontal actionBar">
            ${this.renderClose()}
            <div class="ideaNavigation">
              <slot name="previous"></slot>
              ${this.postPositionCounter
                ? html`<span class="postPositionCounter" dir="ltr" role="status">
                    ${this.postPositionCounter}
                  </span>` : nothing}
              <slot name="next"></slot>
            </div>
            <div class="postTools">${this.renderTopActionButtons()} ${this.renderMenu()}</div>
          </div>
        ` : nothing}
        ${this.onlyRenderTopActionBar ? nothing : this.renderBody()}
      </div>
    `;
  }

  _openPostMenu() {
    (this.$$("#actionMenu") as MdMenu).open = true;
  }

  _shareTap(event: Event) {
    const cover = this.$$("yp-post-cover-media") as YpPostCoverMedia | null;
    shareIdea(event, this.post, cover?.anyImagePath ||
      YpMediaHelpers.getImageFormatUrl(this.post.PostHeaderImages, 0), true);
  }

  get hasPostAccess() {
    if (this.post) {
      return YpAccessHelpers.checkPostAccess(this.post);
    } else {
      return false;
    }
  }

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    if (changes.has("post")) {
      this.isAudioCover = this.post?.cover_media_type === "audio";
      this.transcriptActive = !!this.post?.public_data?.transcript &&
        this.hasPostAccess && window.appGlobals.hasTranscriptSupport === true;
    }
  }

  updateDescriptionIfEmpty(description: string) {
    if (this.post && (!this.post.description || this.post.description == "")) {
      this.post.description = description;
    }
  }

  _refresh() {
    window.appDialogs.getDialogAsync(
      "postEdit",
      (dialog: any /*YpPostEdit*/) => {
        dialog.selected = 0;
        this.fire("refresh");
      }
    );
  }

  _openMovePost() {
    window.appGlobals.activity("open", "movePost");
    //TODO: movePost
    /*window.appDialogs.getDialogAsync('postMove', dialog => {
      dialog.setupAndOpen(this.post, this._refresh.bind(this));
    });*/
  }

  _openPostStatusChangeNoEmails() {
    window.appGlobals.activity("open", "statusChangeNoEmails");
    //TODO: Finish
    /*window.appDialogs.getDialogAsync('postStatusChangeEdit', dialog => {
      dialog.setup(this.post, null, this._refresh.bind(this), true);
      dialog.open('new', { postId: this.post.id, statusChange: true });
    });*/
  }

  _openPostStatusChange() {
    window.appGlobals.activity("open", "post.statusChangeEdit");
    //TODO: Finish
    /*window.appDialogs.getDialogAsync('postStatusChangeEdit', dialog => {
      dialog.setup(this.post, null, this._refresh.bind(this));
      dialog.open('new', { postId: this.post.id, statusChange: true });
    });*/
  }

  _openEdit() {
    window.appGlobals.activity("open", "post.edit");
    YpNavHelpers.redirectTo("/post/" + this.post.id + "/edit");
  }

  _openReport() {
    window.appGlobals.activity("open", "post.report");
    window.appDialogs.getDialogAsync(
      "apiActionDialog",
      (dialog: any /*YpApiActionDialog*/) => {
        dialog.setup(
          "/api/posts/" + this.post.id + "/report",
          this.t("reportConfirmation"),
          this._onReport.bind(this),
          this.t("post.report"),
          "PUT"
        );
        dialog.open();
      }
    );
  }

  _openDelete() {
    window.appGlobals.activity("open", "post.delete");
    window.appDialogs.getDialogAsync(
      "apiActionDialog",
      (dialog: any /*YpApiActionDialog*/) => {
        dialog.setup(
          "/api/posts/" + this.post.id,
          this.t("post.deleteConfirmation"),
          this._onDeleted.bind(this)
        );
        dialog.open();
      }
    );
  }

  _openDeleteContent() {
    window.appGlobals.activity("open", "postDeleteContent");
    window.appDialogs.getDialogAsync(
      "apiActionDialog",
      (dialog: any /*YpApiActionDialog*/) => {
        dialog.setup(
          "/api/posts/" + this.post.id + "/delete_content",
          this.t("postDeleteContentConfirmation")
        );
        dialog.open();
      }
    );
  }

  _openAnonymizeContent() {
    window.appGlobals.activity("open", "postAnonymizeContent");
    window.appDialogs.getDialogAsync(
      "apiActionDialog",
      (dialog: any /*YpApiActionDialog*/) => {
        dialog.setup(
          "/api/posts/" + this.post.id + "/anonymize_content",
          this.t("postAnonymizeContentConfirmation")
        );
        dialog.open();
      }
    );
  }

  _onReport() {
    window.appGlobals.notifyUserViaToast(
      this.t("post.report") + ": " + this.post.name
    );
  }

  _onDeleted() {
    this.dispatchEvent(
      new CustomEvent("yp-refresh-group", { bubbles: true, composed: true })
    );

    YpNavHelpers.redirectTo("/group/" + this.post.group_id);
  }
}
