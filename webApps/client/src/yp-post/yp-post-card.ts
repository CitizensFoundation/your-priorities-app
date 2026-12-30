import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import { ifDefined } from "lit/directives/if-defined.js";

import '@material/web/labs/card/filled-card.js';
import '@material/web/labs/card/elevated-card.js';

import { YpBaseElement } from "../common/yp-base-element.js";
import { ShadowStyles } from "../common/ShadowStyles.js";
import { ideaHref, openIdea, shareIdea } from "./idea-link.js";
import { YpPostBaseWithAnswers } from "./yp-post-base-with-answers.js";


import "../yp-magic-text/yp-magic-text.js";
import "./yp-post-cover-media.js";
import "./yp-post-actions.js";
import "../yp-rating/yp-post-ratings-info.js";

import "./yp-post-tags.js";

import "@material/web/iconbutton/icon-button.js";
import { YpPostCoverMedia } from "./yp-post-cover-media.js";

@customElement("yp-post-card")
export class YpPostCard extends YpPostBaseWithAnswers(YpBaseElement) {
  @property({ type: String })
  selectedMenuItem: string | undefined;

  @property({ type: Boolean })
  mini = false;

  @property({ type: Boolean })
  isAudioCover = false;

  @property({ type: Object })
  override post!: YpPostData;

  //TODO: Make corners on posts card different
  static override get styles() {
    return [
      super.styles,
      ShadowStyles,
      css`
        .post-name {
          margin: 0;
          padding: 16px;
          cursor: pointer;
          vertical-align: middle !important;
          font-size: 20px;
          text-align: start;
          overflow-wrap: anywhere;
        }

        .post-name[largefont] {
          font-size: 19px;
        }

        .postCardCursor {
          cursor: pointer;
        }

        .postCard {
          width: 420px;
        }

        :host {
          display: block;
        }

        .postCard {
          width: 416px;
          border-radius: 4px;
          height: 100%;
        }

        .postCard[hide-post-cover] {
          height: 190px;
        }

        a {
          color: var(--md-sys-color-on-surface);
        }

        .postCard[hide-post-cover][hide-actions] {
          height: 165px;
        }

        .postCard[hide-post-cover][hide-description] {
          height: 140px;
        }

        .postCard[hide-description] {
          height: 372px;
        }

        .postCard[hide-description][hide-actions] {
          height: 331px;
        }

        .postCard[hide-description][hide-post-cover][hide-actions] {
          height: 110px;
        }

        .postCard[hide-actions] {
          height: 402px;
        }

        .postCard[mini] {
          width: 210px;
          height: 100%;
          margin: 0;
          padding-top: 0;
          padding-bottom: 0;
        }

        yp-post-cover-media {
          width: 416px;
          height: 234px;
        }

        yp-post-cover-media[mini] {
          width: 210px;
          height: 118px;
          min-height: 118px;
        }

        .post-name[mini] {
          padding: 16px;
        }

        .description {
          font-size: 16px;
          padding: 16px;
          padding-top: 0;
          align-items: flex-start;
          cursor: pointer;
          height: 84px;
          margin-bottom: 8px;
        }

        .description[widetext] {
          font-size: 16px;
          line-height: 1.3;
        }

        .description[largefont] {
          font-size: 15px;
        }

        .postActions {

        }

        .shareIcon {
          position: absolute;
          left: 8px;
          bottom: 2px;
          text-align: right;
          width: 48px;
          height: 48px;
        }

        .customRatings {
          flex: 1;
          min-width: 0;
        }

        :host {
          width: 100%;
        }

        @media (max-width: 960px) {

          :host {
            width: 100%;
            max-width: 423px;
          }

          .description[has-custom-ratings] {
            padding-bottom: 28px;
          }

          .postCard {
            margin-left: 0;
            margin-right: 0;
            padding-left: 0;
            padding-right: 0;
            width: 100%;
            height: 100%;
          }

          .postCard[mini] {
            width: 210px;
            height: 100%;
          }

          .card {
            margin-left: 0;
            margin-right: 0;
            padding-left: 0;
            padding-right: 0;
            width: 100%;
            height: 100%;
          }

          .card[mini] {
            width: 210px;
            height: 100%;
          }

          yp-post-cover-media {
            width: 100%;
            height: 230px;
          }

          yp-post-cover-media[mini] {
            width: 210px;
            height: 118px;
            min-height: 118px;
          }

          .card {
            height: 100%;
            padding-bottom: 48px;
          }

          .postCard {
            height: 100% !important;
          }

          yp-post-cover-media[audio-cover] {
            width: 100%;
            height: 100px;
          }
        }

        @media (max-width: 420px) {
          yp-post-cover-media {
            height: 225px;
          }
          yp-post-cover-media[audio-cover] {
            height: 100px;
          }
        }

        @media (max-width: 375px) {
          yp-post-cover-media {
            height: 207px;
          }
          yp-post-cover-media[audio-cover] {
            height: 100px;
          }
        }

        @media (max-width: 360px) {
          yp-post-cover-media {
            height: 200px;
          }
          yp-post-cover-media[audio-cover] {
            height: 90px;
          }
        }

        @media (max-width: 320px) {
          yp-post-cover-media {
            height: 180px;
          }
          yp-post-cover-media[audio-cover] {
            height: 90px;
          }
        }

        [hidden] {
          display: none !important;
        }

        #mainArea {
          display: block;
          border-radius: 0.5rem;
          text-decoration: none;
          overflow-wrap: anywhere;
        }
        #mainArea:focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }
        #mainArea[href]:is(:focus-visible, :hover) .post-name { text-decoration: underline; }

        .share[mini] {
          display: none;
        }
      `,
    ];
  }

  renderDescription() {
    return html`
      ${!this.post.public_data?.structuredAnswersJson
        ? html`
            <yp-magic-text
              class="description layout horizontal"
              ?hasCustomRatings="${this.post.Group.configuration?.customRatings}"
              ?hidden="${this.hideDescription}"
              textType="postContent"
              .contentLanguage="${this.post.language}"
              textOnly
              .content="${this.post.description}"
              .contentId="${this.post.id}"
              truncate="220"
            >
            </yp-magic-text>
          `
        : html`
            <yp-magic-text
              id="description"
              textType="postContent"
              .contentLanguage="${this.post.language}"
              ?hidden="${this.hideDescription}"
              textOnly disableTranslation
              .content="${this.structuredAnswerSummary}"
              .contentId="${this.post.id}"
              class="description"
              truncate="120"
            >
            </yp-magic-text>
          `}
    `;
  }

  renderTags() {
    return html` <yp-post-tags .post="${this.post}"></yp-post-tags> `;
  }

  //TODO: Write a server side script to make sure Group.configuration is always there
  override render() {
    return this.post
      ? html`
            <md-elevated-card
              ?mini="${this.mini}"
              ?hide-post-cover="${this.post.Group.configuration?.hidePostCover}"
              ?hide-description="${this.post.Group.configuration?.hidePostDescription}"
              ?hide-actions="${this.post.Group.configuration?.hidePostActionsInGrid}"
              audio-cover="${this.isAudioCover}"
              class="card postCard layout vertical"
              animated
            >
              <div class="layout vertical">
                <a
                  href=${ifDefined(ideaHref(this.post))}
                  @click="${this.goToPostIfNotHeader}"
                  id="mainArea"
                >
                  ${this.post.Group.configuration?.hidePostCover ? nothing : html`
                      <yp-post-cover-media
                        ?mini=${this.mini}
                        .topRadius=${true}
                        .disablePostNavigation=${true}
                        ?audioCover=${this.isAudioCover}
                        .altTag=${this.post.name}
                        .post=${this.post}
                      ></yp-post-cover-media>
                    `}
                  <div class="postNameContainer">
                    <div
                      class="post-name"
                      ?mini="${this.mini}"
                      id="postName"
                      ?largeFont="${this.largeFont}"
                    >
                      <yp-magic-text
                        id="postNameMagicText"
                        textType="postName"
                        ?largeFont="${this.largeFont}"
                        .contentLanguage="${this.post.language}"
                        textOnly
                        .content="${this.post.name}"
                        .contentId="${this.post.id}"
                      >
                      </yp-magic-text>
                    </div>
                  </div>
                  ${this.post.Group.configuration?.usePostTagsForPostCards
                    ? this.renderTags()
                    : this.renderDescription()}
                </a>
                <div
                  ?hidden="${this.post.Group.configuration?.hidePostActionsInGrid}"
                  @click="${this._onBottomClick}"
                >
                  ${!this.mini
                    ? html`
                        <div class="layout horizontal">
                          ${this.post.Group.configuration?.hideSharing
                            ? nothing
                            : html`
                                <div class="share">
                                  <md-icon-button
                                    aria-label="${this.t("post.shareInfo")}"
                                    @click="${this._shareTap}"
                                    ><md-icon
                                      >share</md-icon
                                    ></md-icon-button
                                  >
                                </div>
                              `}
                              <div class="flex"></div>
                          ${this.post.Group.configuration?.customRatings?.length
                            ? html`
                                <yp-post-ratings-info
                                  class="customRatings"
                                  .post="${this.post}"
                                ></yp-post-ratings-info>
                              `
                            : html`
                                <yp-post-actions
                                  class="postActions"
                                  .post="${this.post}"
                                  .forceShowDebate=${!!this.post.Group.configuration?.forceShowDebateCountOnPost}
                                  ?hidden="${this.mini}"
                                >
                                </yp-post-actions>
                              `}
                        </div>
                      `
                    : nothing}
                </div>
              </div>
          </md-elevated-card>
        `
      : nothing;
  }

  _onBottomClick(event: CustomEvent) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  clickOnA() {
    this.$$("#mainArea")?.click();
  }


  _shareTap(event: Event) {
    const cover = this.$$("yp-post-cover-media") as YpPostCoverMedia | null;
    shareIdea(event, this.post, cover?.anyImagePath);
  }

  get hideDescription(): boolean {
    return (this.mini ||
      (this.post &&
        this.post.Group.configuration &&
        this.post.Group.configuration.hidePostDescription)) as boolean;
  }

  goToPostIfNotHeader(event: MouseEvent) {
    if (event.composedPath().some(item => item instanceof HTMLMediaElement)) {
      // Playback controls own the click, including when nested in the idea link.
      event.preventDefault();
      return;
    }
    openIdea(this.post, event, this.mini);
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);
    if (changedProperties.has("post") && this.post) {
      if (this.post.cover_media_type === "audio") {
        this.isAudioCover = true;
      } else {
        this.isAudioCover = false;
      }
    }
  }

  updateDescriptionIfEmpty(description: string) {
    if (!this.post.description || this.post.description == "") {
      this.post.description = description;
    }
  }

  _refresh() {
    //TODO: Fix ts type
    window.appDialogs.getDialogAsync(
      "postEdit",
      (dialog: { selected: number }) => {
        dialog.selected = 0;
        this.fire("refresh");
      }
    );
  }

  _openReport() {
    window.appGlobals.activity("open", "post.report");
    //TODO: Fix ts type
    window.appDialogs.getDialogAsync(
      "apiActionDialog",
      (dialog: {
        setup: (
          arg0: string,
          arg1: string,
          arg2: () => void,
          arg3: string,
          arg4: string
        ) => void;
        open: () => void;
      }) => {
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

  _onReport() {
    window.appGlobals.notifyUserViaToast(
      this.t("post.report") + ": " + this.post.name
    );
  }
}
