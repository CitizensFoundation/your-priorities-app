import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import { ifDefined } from "lit/directives/if-defined.js";

import "@material/web/labs/card/filled-card.js";
import "@material/web/labs/card/elevated-card.js";

import { YpBaseElement } from "../common/yp-base-element.js";
import { ideaHref, openIdea, shareIdea } from "./idea-link.js";
import { YpPostBaseWithAnswers } from "./yp-post-base-with-answers.js";

import "../yp-magic-text/yp-magic-text.js";
import "./yp-post-cover-media.js";
import "./yp-post-actions.js";
import "../yp-rating/yp-post-ratings-info.js";

import "./yp-post-tags.js";

import "@material/web/iconbutton/outlined-icon-button.js";
import { YpPostCoverMedia } from "./yp-post-cover-media.js";

@customElement("yp-post-list-item")
export class YpPostListItem extends YpPostBaseWithAnswers(YpBaseElement) {
  @property({ type: String })
  selectedMenuItem: string | undefined;

  @property({ type: Boolean })
  mini = false;

  @property({ type: Boolean })
  isAudioCover = false;

  @property({ type: Object })
  override post!: YpPostData;

  static override get styles() {
    return [super.styles, css`
      :host { display: block; width: 100%; min-width: 0; }
      .outerContainer {
        margin-inline: var(--yp-page-inset, 1rem);
        padding-block: 0 var(--yp-idea-bottom-space, 1.25rem);
        border-bottom: 1px solid var(--md-sys-color-outline-variant);
        overflow-wrap: anywhere;
      }
      :host([is-last-item]) .outerContainer { border-bottom: 0; }
      #mainArea {
        display: block;
        color: var(--md-sys-color-on-surface);
        text-decoration: none;
        border-radius: 0.375rem;
      }
      #mainArea:focus-visible { outline: 3px solid currentColor; outline-offset: 4px; }
      #mainArea[href]:is(:hover,:focus-visible) .post-name {
        text-decoration: underline;
        text-decoration-thickness: 0.08em;
        text-underline-offset: 0.15em;
      }
      .postCopy { min-width: 0; flex: 1; }
      .post-name {
        hyphens: auto;
        margin: 0 0 0.375rem;
        font: 700 1.375rem/1.38 var(--md-ref-typeface-brand, system-ui);
        text-align: start;
      }
      .description {
        display: block;
        font-size: 1rem;
        line-height: 1.55;
        max-width: 72ch;
      }
      .bottomBar { align-items: start; flex-wrap: wrap; margin-block-start: 0.75rem; row-gap: 0.75rem; }
      .actionsBar { min-width: 0; max-width: 100%; }
      .customRatings, .postActions { min-width: 0; }
      .share { margin-inline-start: 0.5rem; }
      yp-post-cover-media {
        width: min(37%, 22.5rem);
        flex-shrink: 0;
        aspect-ratio: 16 / 9;
        align-self: flex-start;
        margin-inline-end: 2rem;
      }
      @media (max-width: 960px) {
        .post-name { font-size: 1.25rem; }
        yp-post-cover-media {
          width: 100%;
          margin: 0 0 1rem;
        }
        .postCopy { flex-basis: 100%; }
      }
      .post-name[largefont] { font-size: 1.5rem; }
      .description[largefont] { font-size: 1.1875rem; }
      @media (max-width: 360px) {
        .share { margin-inline-start: 0; }
      }
    `];
  }

  get structuredAnswerTruncateLength(): number {
    const textLimit = 272;
    const formattedAnswer = this.structuredAnswerSummary;
    const totalLength = formattedAnswer.length;

    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const urls = formattedAnswer.match(urlRegex) || [];

    let urlAdjustment = 0;
    urls.forEach((url) => {
      urlAdjustment += url.length - 23;
    });

    if (urls.length > 0) {
      return textLimit + urlAdjustment;
    } else {
      return textLimit;
    }
  }

  renderDescription() {
    return html`
      ${!this.post.public_data?.structuredAnswersJson
        ? html`
            <yp-magic-text
              class="description"
              ?largefont=${this.largeFont}
              ?hasCustomRatings="${this.post.Group.configuration
                ?.customRatings}"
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
              .truncate="${this.structuredAnswerTruncateLength}"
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
            <div
              ?mini="${this.mini}"
              class="outerContainer"
            >
              <div class="layout vertical innerContainer">
                <a
                  href=${ifDefined(ideaHref(this.post))}
                  @click="${this.goToPostIfNotHeader}"
                  id="mainArea"
                >
                  <div class="layout horizontal ${!this.wide ? "wrap" : ""}">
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
                    <div class="postCopy">
                      <h2 class="post-name"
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
                      </h2>
                      ${
                        this.post.Group.configuration?.usePostTagsForPostCards
                          ? this.renderTags()
                          : this.renderDescription()
                      }
                    </div>
                  </div>
                </a>
              </div>
              <div
                  class="layout horizontal bottomBar"
                ?hidden="${
                  this.post.Group.configuration?.hidePostActionsInGrid
                }"
                  @click="${this._onBottomClick}"
                >
                  ${this.renderActions()}
                  <div class="flex"></div>
                        ${this.renderDebate()}
                        ${this.renderShare()}
              </div>
            </div>
        `
      : nothing;
  }

  renderShare() {
    return html`
      ${this.post.Group.configuration?.hideSharing
        ? nothing
        : html`
            <div class="share">
              <md-filled-tonal-icon-button
                aria-label="${this.t("post.shareInfo")}"
                @click="${this._shareTap}"
                ><md-icon>share</md-icon></md-filled-tonal-icon-button
              >
            </div>
          `}
    `;
  }

  renderDebate() {
    return html`
      <yp-post-actions
        class="postActions"
        .post="${this.post}"
        onlyShowDebate
        ?hidden="${this.mini}"
      >
      </yp-post-actions>
    `;
  }

  renderActions() {
    return html`<div class="layout horizontal start actionsBar">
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
              forceHideDebate
              .forceShowDebate=${!!this.post.Group.configuration?.forceShowDebateCountOnPost}
              ?hidden="${this.mini}"
            >
            </yp-post-actions>
          `}
    </div>`;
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
