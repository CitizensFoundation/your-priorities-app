import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";

import { YpBaseElement } from "../common/yp-base-element.js";

import "@material/web/progress/circular-progress.js";
import "@material/web/iconbutton/icon-button.js";

import "@material/web/radio/radio.js";

import "../yp-survey/yp-structured-question-edit.js";

import { YpStructuredQuestionEdit } from "../yp-survey/yp-structured-question-edit.js";
import { QuestionTranslations, YpSurveyHelpers } from "../yp-survey/YpSurveyHelpers.js";

@customElement("yp-registration-questions")
export class YpRegistrationQuestions extends YpBaseElement {
  @property({ type: Object })
  group: YpGroupData | undefined;

  @property({ type: Array })
  structuredAnswers: Array<Record<string, string>> | undefined;

  private savedAnswers?: YpStructuredAnswer[];

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    if (changes.has("group") || changes.has("structuredAnswers") || changes.has("selectedSegment")) {
      // Registration records use labels, so each occurrence can fill only one field.
      const byLabel = new Map<string, string[]>();
      for (const entry of this.structuredAnswers ?? []) {
        for (const [label, value] of Object.entries(entry)) {
          const values = byLabel.get(label);
          if (values) values.push(value);
          else byLabel.set(label, [value]);
        }
      }
      this.savedAnswers = this.filteredQuestions?.flatMap(question => {
        if (!question.uniqueId || !YpSurveyHelpers.isAnswerQuestion(question)) return [];
        const value = byLabel.get(question.originalText ?? question.text)?.shift();
        return value === undefined ? [] : [{ uniqueId: question.uniqueId, value }];
      });
    }
  }

  @property({ type: Array })
  translatedQuestions: Array<YpStructuredQuestionData> | undefined;

  @property({ type: Boolean })
  autoTranslate = false;

  @property({ type: String })
  selectedSegment: string | undefined;

  @property({ type: Array })
  segments: Array<YpStructuredQuestionData> | undefined;

  liveQuestionIds: Array<number> = [];

  uniqueIdsToElementIndexes: Record<string, number> = {};

  liveUniqueIds: Array<string> = [];

  liveUniqueIdsAll: Array<{ uniqueId: string; atIndex: number }> = [];

  constructor() {
    super();
    new QuestionTranslations(this, "registration");
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener(
      "yp-auto-translate",
      this._autoTranslateEvent.bind(this)
    );
    this.addListener("yp-skip-to-unique-id", this._skipToId);
    this.addListener("yp-goto-next-index", this._goToNextIndex);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeGlobalListener(
      "yp-auto-translate",
      this._autoTranslateEvent.bind(this)
    );
    this.removeListener("yp-skip-to-unique-id", this._skipToId);
    this.removeListener("yp-goto-next-index", this._goToNextIndex);
  }

  static override get styles() {
    return [
      super.styles,
      css`
        @media (max-width: 800px) {
          yp-structured-question-edit {
            padding-left: 0;
            padding-right: 0;
          }
        }

        [hidden] {
          display: none !important;
        }

        .segmentQuestionIntro {
          margin-top: 16px;
        }
      `,
    ];
  }

  _goToNextIndex(event: CustomEvent) {
    const currentPos = this.liveQuestionIds.indexOf(event.detail.currentIndex);
    if (currentPos < this.liveQuestionIds.length - 1) {
      const item = this.$$(
        "#structuredQuestionContainer_" + this.liveQuestionIds[currentPos + 1]
      ) as HTMLElement;
      item.scrollIntoView({
        block: "end",
        inline: "end",
        behavior: "smooth",
      });
      item.focus();
    }
  }

  _skipToId(event: CustomEvent, showItems: boolean) {
    const toId = event.detail.toId.replace(/]/g, "");
    const fromId = event.detail.fromId.replace(/]/g, "");
    const toIndex = this.uniqueIdsToElementIndexes[toId];
    const item = this.$$(
      "#structuredQuestionContainer_" + toIndex
    ) as HTMLElement;
    item.scrollIntoView({
      block: "end",
      inline: "end",
      behavior: "smooth",
    });
    item.focus();
  }

  _skipToWithHideId(event: CustomEvent, showItems: boolean) {
    let foundFirst = false;
    if (this.$$("#surveyContainer")) {
      const children = this.$$("#surveyContainer")!
        .children as unknown as Array<YpStructuredQuestionEdit>;
      for (let i = 0; i < children.length; i++) {
        const toId = event.detail.toId.replace(/]/g, "");
        const fromId = event.detail.fromId.replace(/]/g, "");
        if (
          children[i + 1] &&
          children[i + 1].question &&
          children[i + 1].question.uniqueId &&
          children[i + 1].question.uniqueId!.substring(
            children[i + 1].question.uniqueId!.length - 1
          ) === "a"
        ) {
          children[i].question.uniqueId = children[
            i + 1
          ].question.uniqueId!.substring(
            0,
            children[i + 1].question.uniqueId!.length - 1
          );
        }
        if (
          children[i].question &&
          event.detail.fromId &&
          children[i].question.uniqueId === fromId
        ) {
          foundFirst = true;
        } else if (
          children[i].question &&
          event.detail.toId &&
          (children[i].question.uniqueId === toId ||
            children[i].question.uniqueId === toId + "a")
        ) {
          break;
        } else {
          if (foundFirst) {
            if (showItems) {
              (children[i] as HTMLElement).hidden = false;
            } else {
              (children[i] as HTMLElement).hidden = true;
            }
          }
        }
      }
    } else {
      console.error("No survey container found");
    }
  }

  override render() {
    return this.group
      ? html` ${
          this.segments
            ? html`
                <div class="segmentQuestionIntro">${this.t("choose")}</div>

                ${this.segments.map((radioButton, buttonIndex) => {
                  return html`
                    <label>
                      <md-radio
                        @change="${this._radioChanged}"
                        .value=${radioButton.segmentName ?? radioButton.originalText ?? radioButton.text}
                        id="segmentRadio_${buttonIndex}"
                        name="registration-segment"
                      >
                      </md-radio>
                      ${radioButton.text}
                    </label>
                  `;
                })}
              `
            : nothing
        }
        ${
          this.filteredQuestions
            ? keyed(this.selectedSegment, html`<div id="surveyContainer" class="layout vertical center-center">
                ${this.filteredQuestions.map((question, index) => {
                  return html`
                    <yp-structured-question-edit
                      .index="${index}"
                      use-small-font
                      is-from-new-post
                      id="structuredQuestionContainer_${index}"
                      .structuredAnswers=${this.savedAnswers}
                      .question="${question}"
                    >
                    </yp-structured-question-edit>
                  `;
                })}
              </div>`)
            : nothing
        }</div>`
      : nothing;
  }

  get structuredQuestions(): Array<YpStructuredQuestionData> | undefined {
    if (this.group && this.group.configuration.registrationQuestionsJson) {
      if (this.translatedQuestions) {
        return this.translatedQuestions;
      } else {
        return this.group.configuration.registrationQuestionsJson;
      }
    } else {
      return undefined;
    }
  }

  get filteredQuestions() {
    if (this.structuredQuestions) {
      const filteredQuestions: Array<YpStructuredQuestionData> = [];
      this.structuredQuestions.forEach((question) => {
        if (
          !this.segments ||
          (this.selectedSegment &&
            YpSurveyHelpers.questionType(question) !== "segment" &&
            question.segmentName === this.selectedSegment)
        ) {
          filteredQuestions.push(question);
        }
      });
      return filteredQuestions;
    } else {
      return null;
    }
  }

  _autoTranslateEvent(event: CustomEvent) {
    this.autoTranslate = event.detail;
  }

  async focusFirstQuestion(): Promise<boolean> {
    await this.updateComplete;
    const firstQuestion =
      this.renderRoot.querySelector<YpStructuredQuestionEdit>(
        "yp-structured-question-edit"
      );
    if (firstQuestion) {
      await firstQuestion.updateComplete;
      const questionRoot =
        (firstQuestion as unknown as { renderRoot?: ShadowRoot }).renderRoot ||
        firstQuestion.shadowRoot;
      let focused = false;

      if (firstQuestion.isInputField) {
        firstQuestion.focus();
        focused = firstQuestion.matches(":focus-within");
      }

      if (!focused) {
        const focusTarget = questionRoot?.querySelector<HTMLElement>(
          "[tabindex]:not([tabindex='-1']), input, textarea, select, button, md-radio, md-checkbox"
        );
        if (focusTarget) {
          focusTarget.focus();
          const activeInQuestion =
            (questionRoot as ShadowRoot | null)?.activeElement === focusTarget;
          const activeInDocument = this.ownerDocument.activeElement === focusTarget;
          focused =
            activeInQuestion ||
            activeInDocument ||
            focusTarget.matches(":focus") ||
            focusTarget.matches(":focus-visible");
        }
      }

      if (focused) {
        return true;
      }
    }

    const fallback = this.renderRoot.querySelector<HTMLElement>(
      "[tabindex]:not([tabindex='-1']), md-outlined-text-field, input, textarea, select, button"
    );
    if (fallback) {
      fallback.focus();
      return true;
    }

    return false;
  }

  _setupQuestions() {
    if (this.filteredQuestions) {
      const liveQuestionIds: Array<number> = [];
      const liveUniqueIds: Array<string> = [];
      const liveUniqueIdsAll: Array<any> = [];
      const uniqueIdsToElementIndexes: Record<string, number> = {};
      this.filteredQuestions.forEach((question, index) => {
        if (YpSurveyHelpers.isAnswerQuestion(question)) {
          if (
            !this.segments ||
            (this.selectedSegment &&
              question.segmentName === this.selectedSegment)
          ) {
            liveQuestionIds.push(index);
            uniqueIdsToElementIndexes[question.uniqueId!] = index;
            liveUniqueIds.push(question.uniqueId!);
            liveUniqueIdsAll.push({
              uniqueId: question.uniqueId,
              atIndex: index,
            });
          }
        }
      });
      this.liveQuestionIds = liveQuestionIds;
      this.liveUniqueIds = liveUniqueIds;
      this.liveUniqueIdsAll = liveUniqueIdsAll;
      this.uniqueIdsToElementIndexes = uniqueIdsToElementIndexes;
    }
  }

  _checkForSegments() {
    if (this.structuredQuestions) {
      const segments: Array<YpStructuredQuestionData> = [];
      this.structuredQuestions.forEach((question, index) => {
        if (YpSurveyHelpers.questionType(question) === "segment") {
          segments.push(question);
        }
      });

      this.segments = segments.length ? segments : undefined;
    } else {
      this.segments = undefined;
    }
  }

  getAnswers() {
    const answers: Array<Record<string, string>> = [];
    this.liveQuestionIds.forEach((liveIndex) => {
      const questionElement = this.$$(
        "#structuredQuestionContainer_" + liveIndex
      ) as YpStructuredQuestionEdit;
      if (questionElement) {
        const text = questionElement.question.originalText ?? questionElement.question.text;

        const answer = questionElement.getAnswer();

        if (answer) {
          answers.push({ [text]: String(answer.value) });
        } else {
          console.warn("No answer for question: " + text);
        }
      }
    });
    // The wire format omits unanswered questions. Feeding it back into the
    // editors could move a later answer to an earlier field with the same label.
    return answers;
  }

  validate() {
    let valid = true;
    let hasFoundOne = false;
    this.liveQuestionIds.forEach((liveIndex) => {
      const questionElement = this.$$(
        "#structuredQuestionContainer_" + liveIndex
      ) as YpStructuredQuestionEdit;
      questionElement.classList.remove("error");
      if (questionElement && !questionElement.checkValidity()) {
        valid = false;
        if (!hasFoundOne) {
          questionElement.scrollIntoView();
          hasFoundOne = true;
        }
        questionElement.classList.add("error");
      }
      questionElement.requestUpdate();
    });

    if (this.segments && !this.selectedSegment) {
      valid = false;
    }
    return valid;
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>): void {
    super.updated(changedProperties);

    if (
      changedProperties.has("group") ||
      changedProperties.has("translatedQuestions")
    ) {
      this._checkForSegments();
      this._setupQuestions();
    }
  }

  _radioChanged(event: CustomEvent) {
    this.selectedSegment = (event.currentTarget as HTMLInputElement).value;
    this._setupQuestions();
    setTimeout(() => {
      this.fire("questions-changed");
    });
  }
}
