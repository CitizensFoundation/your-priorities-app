import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import { sanitizeContent } from "../common/sanitizeContent.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import linkifyHtml from "linkify-html";

import { YpBaseElement } from "../common/yp-base-element.js";

import "@material/web/progress/linear-progress.js";
import "@material/web/button/filled-tonal-button.js";

@customElement("yp-magic-text")
export class YpMagicText extends YpBaseElement {
  @property({ type: String })
  content: string | undefined;

  @property({ type: String })
  truncatedContent: string | undefined;

  @property({ type: String })
  postfixText = "";

  @property({ type: Number })
  contentId: number | undefined;

  @property({ type: Number })
  extraId: number | undefined;

  @property({ type: Number })
  additionalId: number | undefined;

  @property({ type: Boolean })
  unsafeHtml = false;

  @property({ type: String })
  textType: string | undefined;

  @property({ type: String })
  contentLanguage: string | undefined;

  @property({ type: String })
  processedContent: string | undefined;

  @property({ type: String })
  finalContent: string | undefined;

  @property({ type: Boolean })
  autoTranslate = false;

  @property({ type: Boolean })
  useFullWidth = false;

  @property({ type: Number })
  truncate: number | undefined;

  @property({ type: String })
  moreText: string | undefined;

  @property({ type: String })
  closeDialogText: string | undefined;

  @property({ type: Boolean })
  textOnly = false;

  @property({ type: Boolean })
  isDialog = false;

  @property({ type: Boolean })
  disableTranslation = false;

  @property({ type: Boolean })
  simpleFormat = false;

  /** @deprecated Formatted content is always sanitized before rendering. */
  @property({ type: Boolean })
  skipSanitize = false;

  @property({ type: Boolean })
  removeUrls = false;

  @property({ type: Boolean })
  isFetchingTranslation = false;

  @property({ type: String })
  structuredQuestionsConfig: string | undefined;

  @property({ type: Number })
  linkifyCutoff = 25;

  @property({ type: Boolean, reflect: true })
  widetext = false;

  private translation?: AbortController;
  private refreshContent = true;

  override connectedCallback() {
    super.connectedCallback();
    this.autoTranslate = !!window.appGlobals.autoTranslate || (!this.hasUpdated && this.autoTranslate);
    this.addGlobalListener("yp-auto-translate", this._autoTranslateEvent.bind(this));
    this.addGlobalListener("yp-logged-in", () => {
      this.refreshContent = true;
      this.requestUpdate();
    });
    this.refreshContent = true;
    if (this.hasUpdated) this.requestUpdate();
  }

  override disconnectedCallback() {
    this.translation?.abort();
    super.disconnectedCallback();
  }

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
        }

        :host([use-full-width]) {
          width: 100%;
          box-sizing: border-box;
        }

        .container.fullWidth {
          width: 100%;
          box-sizing: border-box;
        }

        /* User content may be written in a different direction to the UI. */
        .container > div:first-child {
          unicode-bidi: plaintext;
        }

        .container img {
          max-width: 100%;
          height: auto;
        }

        .moreText {
          margin-top: 24px;
        }

        .no-flex {
          flex: none;
        }

        .end {
          align-self: end;
        }

        .middle {
          align-self: center;
        }

        a {
          color: var(--md-sys-color-on-surface);
        }

        md-linear-progress {
          margin-top: 12px;
          width: 80%;
        }

        @media (max-width: 600px) {
          .moreText {
            margin-bottom: 2px;
          }
        }
      `,
    ];
  }

  protected renderContent() {
    const text = this.finalContent ?? this.truncatedContent ?? "";
    if (!this.textOnly && (this.unsafeHtml || this.finalContent != null) && text.includes("<")) {
      return unsafeHTML(sanitizeContent(text, { includeImages: this.unsafeHtml }));
    }
    return text;
  }

  override render() {
    return html`
      <div class="container layout vertical ${this.useFullWidth ? "fullWidth" : ""}">
        <div>${this.renderContent()}${this.postfixText}</div>
        ${this.showMoreText && this.moreText
          ? html`<div class="layout vertical center-center">
              <md-filled-tonal-button
                class="moreText no-flex middle"
                @click="${this._openFullScreen}"
                >${this.moreText}</md-filled-tonal-button
              >
            </div> `
          : nothing}
        <md-linear-progress
          aria-label=${this.t("Loading")}
          indeterminate
          ?hidden="${!this.isFetchingTranslation}"
        ></md-linear-progress>
      </div>
    `;
  }

  static get doubleWidthLanguages() {
    return ["zh_tw", "hy"];
  }

  static get cyrillicLanguages() {
    return ["ru", "ky"];
  }

  static get widerLanguages() {
    return ["uk", "ky", "uz", "ru", "sr", "zh_tw", "hy", "bg"];
  }

  get showMoreText(): boolean {
    return (
      !this.isDialog &&
      this.moreText !== undefined &&
      this.content !== undefined &&
      this.truncate !== undefined &&
      this.truncate !== null &&
      this.content.length > this.truncate
    );
  }

  _openFullScreen() {
    //TODO: Fix ts type
    window.appDialogs.getDialogAsync(
      "magicTextDialog",
      (dialog: {
        open: (
          arg0: string | undefined,
          arg1: number | undefined,
          arg2: number | undefined,
          arg3: number | undefined,
          arg4: string | undefined,
          arg5: string | undefined,
          arg6: string | undefined,
          arg7: string | undefined,
          arg8: boolean,
          arg9: boolean
        ) => void;
      }) => {
        dialog.open(
          this.content,
          this.contentId,
          this.extraId,
          this.additionalId,
          this.textType,
          this.contentLanguage,
          this.closeDialogText,
          this.structuredQuestionsConfig,
          this.skipSanitize,
          this.disableTranslation
        );
      }
    );
  }

  subClassProcessing() {
    // For sub classes
  }

  get translatedContent(): string {
    return this.finalContent || this.content!;
  }

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    this.widetext = !!this.contentLanguage &&
      (this.largeFont || YpMagicText.widerLanguages.includes(this.contentLanguage));
    if (this.refreshContent || [
      "content", "contentId", "textType", "extraId", "additionalId", "language",
      "contentLanguage", "autoTranslate", "disableTranslation", "truncate", "isDialog",
      "simpleFormat", "structuredQuestionsConfig", "textOnly", "removeUrls", "linkifyCutoff",
    ].some(key => changes.has(key))) {
      this.refreshContent = false;
      this._update();
    }
  }

  _autoTranslateEvent(event: CustomEvent<boolean>) {
    this.autoTranslate = event.detail;
  }

  get indexKey(): string {
    // An index of zero is a real rating or survey choice.
    return JSON.stringify([window.appUser?.user?.id, this.textType, this.contentId,
      this.extraId, this.additionalId, this.contentLanguage, this.language]);
  }

  private translationUrl() {
    if (!this.contentId || !this.textType || !this.language) return;
    let url;
    switch (this.textType) {
      case "postName":
      case "postContent":
      case "postTags":
      case "postTranscriptContent":
        url = "/api/posts/" + this.contentId + "/translatedText";
        break;
      case "pointContent":
      case "pointAdminCommentContent":
        url = "/api/points/" + this.contentId + "/translatedText";
        break;
      case "domainName":
      case "domainContent":
      case "domainWelcomeHtml":
        url = "/api/domains/" + this.contentId + "/translatedText";
        break;
      case "customRatingName":
        url =
          "/api/ratings/" +
          this.contentId +
          "/" +
          this.extraId +
          "/translatedText";
        break;
      case "communityName":
      case "communityContent":
        url = "/api/communities/" + this.contentId + "/translatedText";
        break;
      case "aoiQuestionName":
        url =
          "/api/allOurIdeas/" +
          this.contentId +
          "/content/" +
          this.extraId +
          "/translatedText";
        break;
      case "aoiChoiceContent":
        url =
          "/api/allOurIdeas/" +
          this.contentId +
          "/content/" +
          this.extraId +
          "/" +
          this.additionalId +
          "/translatedText";
        break;
      case "aoiWelcomeMessage":
      case "aoiWelcomeHtml":
      case "alternativeTextForNewIdeaButton":
      case "alternativeTextForNewIdeaButtonClosed":
      case "alternativeTextForNewIdeaButtonHeader":
      case "alternativeTextForNewIdeaSaveButton":
      case "customThankYouTextNewPosts":
      case "customTitleQuestionText":
      case "alternativePointForHeader":
      case "customAdminCommentsTitle":
      case "alternativePointAgainstHeader":
      case "urlToReviewActionText":
      case "alternativePointForLabel":
      case "alternativePointAgainstLabel":
      case "groupName":
      case "groupContent":
        url = "/api/groups/" + this.contentId + "/translatedText";
        break;
      case "categoryName":
        url = "/api/categories/" + this.contentId + "/translatedText";
        break;
      case "statusChangeContent":
        url =
          "/api/posts/" +
          this.extraId +
          "/" +
          this.contentId +
          "/translatedStatusText";
        break;
      default:
        return;
    }
    const query = new URLSearchParams({
      textType: this.textType, contentId: String(this.contentId), targetLanguage: this.language,
    });
    return url + "?" + query;
  }

  async _startTranslationAndFinalize() {
    const url = this.translationUrl();
    const source = this.content;
    if (!url || !source || !this.isConnected) return;
    const key = this.indexKey;
    const cache = window.appGlobals.cache;
    const cached = cache.textTranslation(key, source);
    if (cached) {
      this.processedContent = cached;
      this._finalize();
      return;
    }

    const request = this.translation = new AbortController();
    this.isFetchingTranslation = true;
    try {
      const translation = await window.serverApi.getTranslation(url, request.signal);
      if (request.signal.aborted || !this.isConnected || this.indexKey !== key ||
          this.content !== source || !this.autoTranslate || this.disableTranslation ||
          typeof translation?.content !== "string" || !translation.content.trim()) return;
      cache.rememberTranslation(key, source, translation.content);
      this.processedContent = translation.content;
      this._finalize();
      this.fire("new-translation");
    } catch (error) {
      // The original remains visible when translation is unavailable.
      if (!request.signal.aborted) console.warn("Translation unavailable", error);
    } finally {
      if (this.translation === request) {
        this.translation = undefined;
        this.isFetchingTranslation = false;
      }
    }
  }

  _update() {
    this.translation?.abort();
    this.translation = undefined;
    this.isFetchingTranslation = false;
    this.truncatedContent = this.processedContent = this.content;
    this.finalContent = undefined;
    if (!this.content) return;
    this._finalize();
    if (this.autoTranslate && this.language !== this.contentLanguage && !this.disableTranslation) {
      void this._startTranslationAndFinalize();
    }
  }

  _setupStructuredQuestions() {
    if (this.structuredQuestionsConfig) {
      let structuredQuestionsJson;
      try {
        structuredQuestionsJson = JSON.parse(this.structuredQuestionsConfig);
      } catch (error) {
        structuredQuestionsJson = null;
      }

      if (structuredQuestionsJson) {
        // TODO: setup json display
      } else {
        const questionComponents = this.structuredQuestionsConfig.split(",");
        if (questionComponents.length > 1) {
          const structuredQuestions = questionComponents
            .filter((question, index) => index % 2 === 0 && !!question)
            .map(question => question.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
          if (!structuredQuestions.length) return;
          const regEx = new RegExp(
            "(" + structuredQuestions.join("|") + ")",
            "ig"
          );
          this.processedContent = this.processedContent?.replace(
            regEx,
            "<b>$1</b>"
          );
        } else {
          console.warn("Not questions for structuredQuestionsConfig");
        }
      }
    }
  }

  _finalize() {
    if (!this.isDialog && this.truncate && this.processedContent) {
      const width = this.autoTranslate && YpMagicText.doubleWidthLanguages.includes(this.language)
        ? Math.floor(this.truncate / 2) : this.truncate;
      this.processedContent = YpMagicText.truncateText(
        this.processedContent.trim(), Math.max(1, width), "..."
      );
    }

    if (this.removeUrls && this.processedContent) {
      this.processedContent = this.processedContent.replace(/(?:https?|ftp):\/\/\S+/g, "");
    }

    if (!this.textOnly) this._linksAndEmojis();

    if (this.simpleFormat && !this.textOnly && this.processedContent) {
      this.processedContent = this.processedContent
        .trim()
        .replace(/(\n)/g, "<br>");
    }

    if (!this.textOnly) {
      this._setupStructuredQuestions();
      this.subClassProcessing();
    }

    this.finalContent = this.processedContent !== this.content ? this.processedContent : undefined;
  }

  _linksAndEmojis() {
    if (!this.processedContent) return;
    this.processedContent = linkifyHtml(this.processedContent, {
      target: "_blank",
      format: (value: string, type: string) => type === "url" && value.length > this.linkifyCutoff
        ? value.slice(0, this.linkifyCutoff) + "…" : value,
    }).replace(/&amp;/g, "&");
  }

  static truncateText(
    input: string,
    length: number,
    killwords: string | undefined = undefined,
    end: number | undefined = undefined
  ) {
    length = length || 255;

    if (input.length <= length) return input;

    if (killwords) {
      input = input.substring(0, length);
    } else {
      let idx = input.lastIndexOf(" ", length);
      if (idx === -1) {
        idx = length;
      }

      input = input.substring(0, idx);
    }

    input += end !== undefined && end !== null ? end : "...";
    return input;
  }

  static trim(input: string): string {
    return input.replace(/^\s*|\s*$/g, "").trim();
  }
}
