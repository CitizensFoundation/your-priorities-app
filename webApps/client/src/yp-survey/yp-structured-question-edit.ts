import "@material/web/textfield/outlined-text-field.js";
import { html, css, nothing, TemplateResult } from "lit";
import { property, customElement } from "lit/decorators.js";

import { keyed } from "lit/directives/keyed.js";
import { sanitizeContent } from "../common/sanitizeContent.js";
import linkifyHtml from "linkify-html";

import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";

import "@material/web/checkbox/checkbox.js";
import "@material/web/textfield/filled-text-field.js";
import "@material/web/radio/radio.js";

import { ifDefined } from "lit/directives/if-defined.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import "./yp-simple-html-editor.js";

import { YpSurveyHelpers } from "./YpSurveyHelpers.js";
import { YpSimpleHtmlEditor } from "./yp-simple-html-editor.js";
import { YpBaseElement } from "../common/yp-base-element.js";

import { TextField } from "@material/web/textfield/internal/text-field.js";
import { Checkbox } from "@material/web/checkbox/internal/checkbox.js";
import { Radio } from "@material/web/radio/internal/radio.js";

type Choice = Pick<YpRadioButtonData, "text" | "originalText" | "isSpecify">;

// Drafts can retain choice boundaries that the submission format cannot express.
export interface StructuredDraftAnswer {
  uniqueId: string;
  value: YpStructuredAnswer["value"] | string[];
  // Only needed when a survey reuses an ID for more than one question.
  questionIndex?: number;
}

@customElement("yp-structured-question-edit")
export class YpStructuredQuestionEdit extends YpBaseElement {
  @property({ type: Object })
  question!: YpStructuredQuestionData;

  @property({ type: Number })
  index: number | undefined;

  @property({ type: Boolean })
  hideQuestionIndex = false;

  @property({ type: String })
  formName: string | undefined;

  @property({ type: Boolean })
  dontFocusFirstQuestion = false;

  @property({ type: Boolean, attribute: "use-small-font" })
  useSmallFont = false;

  @property({ type: Boolean })
  longFocus = false;

  @property({ type: Boolean })
  isLastRating = false;

  @property({ type: Boolean })
  isFirstRating = false;

  @property({ type: Boolean, attribute: "is-from-new-post" })
  isFromNewPost = false;

  @property({ type: Array })
  structuredAnswers: StructuredDraftAnswer[] | undefined;

  @property({ type: Number })
  debounceTimeMs = 2000;

  @property({ type: Boolean })
  disabled = false;

  radioKeypress = false;
  radioKeypressResetTimer: ReturnType<typeof setTimeout> | undefined;

  debunceChangeEventTimer: ReturnType<typeof setTimeout> | undefined;

  private draft?: StructuredDraftAnswer["value"];

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    const previous = changes.get("question") as YpStructuredQuestionData | undefined;
    if (changes.has("structuredAnswers") ||
        (changes.has("question") && (!previous || previous.uniqueId !== this.question.uniqueId ||
          YpSurveyHelpers.questionType(previous) !== this.questionType))) {
      clearTimeout(this.debunceChangeEventTimer);
      this.draft = this.structuredAnswers?.find(answer =>
        answer?.uniqueId === this.question.uniqueId &&
        (answer.questionIndex === undefined || answer.questionIndex === this.index))?.value ?? this.question.value;
    }
  }

  override updated(changes: Map<PropertyKey, unknown>) {
    super.updated(changes);
    if ((changes.has("question") || changes.has("structuredAnswers")) && this.draft != null) {
      this.setAnswer(this.draft);
    }
    if (this.questionType === "checkboxes" && changes.has("disabled")) this.adjustCheckboxLimit();
  }

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
          font-size: 16px;
        }

        md-outlined-text-field {
          --md-filled-field-container-color: var(
            --md-sys-color-surface
          ) !important;
        }

        .question {
          margin-top: 32px;
          margin-bottom: 8px;
          font-size: 18px;
          line-height: 1.5;
        }

        .question[use-small-font] {
          font-size: 16px;
        }

        .subTitle {
          font-size: 16px;
          margin-top: 8px;
          margin-bottom: 8px;
        }

        .subTitle [use-small-font] {
          font-size: 14px;
        }

        hr {
          border-top: 2px dashed var(--accent-color);
          margin-top: 48px;
          margin-bottom: 32px;
        }

        .general {
        }

        .noBottomMargin {
          margin-bottom: 0;
        }

        .header[is-not-first] {
          margin-top: 54px;
        }

        md-menu {
          margin-top: 16px;
        }

        .numberInput {
        }

        md-checkbox {
          margin-bottom: 16px;
        }

        md-outlined-text-field {
          width: 100%;
        }

        md-outlined-text-field[use-small-font] {
          --md-outlined-text-field-container-label: {
            font-size: 16px;
          }
        }

        md-outlined-text-field {
          margin-bottom: 8px;
          margin-top: 8px;
        }

        .radioGroup {
          margin-top: 16px;
          margin-bottom: 16px;
          font-size: 16px;
        }

        .radioLabel {
          width: 100%;
          margin: 16px;
          margin-bottom: 8px;
        }

        md-checkbox {
          margin-left: 8px;
        }

        .checkboxLabel {
          width: 100%;
          align-self: start;
          margin-left: 12px;
          margin-top: 8px;
          margin-bottom: 8px;
        }

        md-radio {
          width: 40px;
        }

        .checkBoxesLabel {
          margin-bottom: 36px;
        }

        .radiosLabel {
          margin-bottom: 0px;
          margin-top: 42px;
        }

        .radiosLabel[is-first-rating] {
          margin-top: 42px;
        }

        md-outlined-text-field.textAreaLong {
          --md-outlined-text-field-container: {
            margin: 0;
            padding: 0;
          }
        }

        md-outlined-text-field.textAreaLong {
          --md-outlined-text-field-container: {
            margin: 0;
            padding: 0;
          }
        }

        .longQuestion {
          font-size: 18px;
          padding-bottom: 0;
          margin-bottom: 0px;
          font-weight: 500;
          font-family: var(--md-ref-typeface-brand);
        }

        .longQuestion[use-small-font] {
          font-size: 16px;
        }

        .longQuestion[is-from-new-post] {
        }

        .question[is-from-new-post] {
        }

        .longQuestion[has-content] {
          font-size: 12px;
        }

        .longQuestion[has-focus] {
        }

        md-checkbox {
          margin-top: 8px;
          margin-bottom: 8px;
        }

        .general[less-bottom-margin] {
        }

        .general[extra-top-margin] {
        }

        [hidden] {
          display: none !important;
        }

        .header {
          font-size: 26px;
          font-weight: bold;
          line-height: 1.5;
        }

        .header[is-first] {
          background-color: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
          font-size: 32px;
          padding: 24px;
        }

        @media (min-width: 800px) {
          md-outlined-text-field[half-width-desktop] {
            width: 50%;
          }

          :host {
            padding: 0;
            margin: 0;
          }
        }

        .specifyInput {
          max-width: 220px;
          margin-left: 48px;
          margin-top: 0px;
          margin-bottom: 0;
        }

        .specifyCheckBox {
          margin-left: 42px;
          margin-bottom: 12px;
        }

        :host(.error) > div {
          border: 2px solid var(--md-sys-color-error);
          padding: 6px;
          margin: 6px;
        }

        @media (max-width: 600px) {
          .header {
            font-size: 22px;
          }

          .header[is-first] {
            font-size: 24px;
          }
        }
      `,
    ];
  }

  get value() {
    // Legacy idea forms collect text by position, without a question ID.
    return this.readValue(true) ?? null;
  }

  set value(value: any) {
    this.setAnswerAfterUpdate(value);
  }

  async setAnswerAfterUpdate(value: any) {
    await this.updateComplete;
    this.setAnswer(value);
  }

  renderTextField(skipLabel = false) {
    const questionIntroId = skipLabel
      ? `structuredQuestionIntro_${this.index}`
      : undefined;
    const subtitleId = this.question.subTitle
      ? `structuredQuestionSubtitle_${this.index}`
      : undefined;
    const ariaLabel = skipLabel ? this.questionAriaLabel : undefined;
    return html`
      <md-outlined-text-field
        id="structuredQuestion_${this.index}"
        .value=${String(this.draft ?? this.question.value ?? "")}
        ?disabled=${this.disabled}
        .label="${!skipLabel ? this.textWithIndex : ""}"
        name="${this.formName || ""}"
        ?use-small-font="${this.useSmallFont}"
        .title="${this.question.text}"
        @keypress="${this._keyPressed}"
        .pattern="${this.question.pattern || ""}"
        type="text"
        inputmode=${ifDefined(this.isNumberSubType ? "decimal" : undefined)}
        ?half-width-desktop="${this.question.halfWidthDesktop}"
        @input="${this._onInput}"
        @change=${this._onInput}
        ?required="${this.question.required}"
        maxlength="${ifDefined(this.question.maxLength || undefined)}"
        aria-labelledby="${ifDefined(questionIntroId)}"
        aria-describedby="${ifDefined(subtitleId)}"
        aria-label="${ifDefined(ariaLabel)}"
      >
      </md-outlined-text-field>
      ${this.question.subTitle
        ? html`<div
            class="subTitle"
            id="structuredQuestionSubtitle_${this.index}"
            ?use-small-font="${this.useSmallFont}"
          >
            ${this.question.subTitle}
          </div>`
        : nothing}
    `;
  }

  renderTextFieldLong() {
    return html`
      <div
        class="question general longQuestion"
        ?is-from-new-post="${this.isFromNewPost}"
        ?has-focus="${this.longFocus}"
        id="structuredQuestionIntro_${this.index}"
      >
        ${unsafeHTML(sanitizeContent(this.textWithIndex))}
      </div>
      ${this.renderTextField(true)}
    `;
  }

  renderTextArea(skipLabel = false) {
    if (this.question.richTextAllowed) {
      return html` <yp-simple-html-editor
        id="structuredQuestion_${this.index}"
        .question="${this.question}"
        @change=${this._onInput}
        @focus="${this.setLongFocus}"
        @blur="${this.setLongUnFocus}"
      >
      </yp-simple-html-editor>`;
    } else {
      const questionIntroId = skipLabel
        ? `structuredQuestionIntro_${this.index}`
        : undefined;
      const ariaLabel = skipLabel ? this.questionAriaLabel : undefined;
      return html`
        <md-outlined-text-field
          id="structuredQuestion_${this.index}"
          data-type="text"
          type="textarea"
          .label="${!skipLabel ? this.textWithIndex : ""}"
          .value=${String(this.draft ?? this.question.value ?? "")}
          ?disabled=${this.disabled}
          minlength="2"
          .pattern="${this.question.pattern || ""}"
          @focus="${this.setLongFocus}"
          @blur="${this.setLongUnFocus}"
          @input="${this._onInput}"
          ?use-small-font="${this.useSmallFont}"
          @change=${this._onInput}
          name="${this.formName || ""}"
          rows="${ifDefined(this.question.rows || 5)}"
          ?required="${this.question.required}"
          maxlength="${ifDefined(this.question.maxLength || undefined)}"
          aria-labelledby="${ifDefined(questionIntroId)}"
          aria-label="${ifDefined(ariaLabel)}"
        >
        </md-outlined-text-field>
      `;
    }
  }

  renderTextAreaLong() {
    return html`
      <div
        class="question general longQuestion"
        ?is-from-new-post="${this.isFromNewPost}"
        ?has-focus="${this.longFocus}"
        ?has-content=${this.draft != null && this.draft !== ""}
        ?use-small-font="${this.useSmallFont}"
        id="structuredQuestionIntro_${this.index}"
      >
        ${unsafeHTML(this.textWithLinks)}
      </div>
      ${this.renderTextArea(true)}
    `;
  }

  renderTextHeader() {
    return html`
      <div
        class="header"
        ?is-not-first="${this.index}"
        ?is-first="${!this.index}"
      >
        ${this.question.text}
      </div>
    `;
  }

  renderTextDescription() {
    return html`
      <div
        class="question general"
        id="structuredQuestionQuestion_${this.index}"
        ?is-from-new-post="${this.isFromNewPost}"
        ?use-small-font="${this.useSmallFont}"
        ?extra-top-margin="${this.question.extraTopMargin}"
        ?less-bottom-margin="${this.question.lessBottomMargin}"
      >
        ${unsafeHTML(this.textWithLinks)}
      </div>
    `;
  }

  renderSeperator() {
    return html` <hr /> `;
  }

  renderRadioButton(radioButton: YpRadioButtonData, buttonIndex: number) {
    return html`
      <label class="layout horizontal center-center">
        <md-radio
          ?use-small-font="${this.useSmallFont}"
          @keydown="${this.setRadioEventType}"
          @change="${this._radioChanged}"
          .value=${this.choiceValue(radioButton)}
          ?disabled=${this.disabled}
          id="structuredQuestionRadioGroup_${this.index}_${buttonIndex}"
          .name="radioButtons${this.index}"
        >
        </md-radio>
        <div class="radioLabel">${radioButton.text}</div>
      </label>
    `;
  }

  renderRadios() {
    return this.question.radioButtons
      ? html`
          <div
            class="question general radiosLabel"
            ?use-small-font="${this.useSmallFont}"
            ?is-from-new-post="${this.isFromNewPost}"
            ?is-first-rating="${this.isFirstRating}"
            id="structuredQuestionIntro_${this.index}"
          >
            ${unsafeHTML(this.textWithLinks)}
          </div>
          <div
            ?required="${this.question.required}"
            id="structuredQuestion_${this.index}"
            role="radiogroup"
            aria-labelledby="structuredQuestionIntro_${this.index}"
            class="${this._getRadioClass()} radioGroup"
          >
            ${this.question.radioButtons.map(
              (radioButton, buttonIndex) => html`
                ${!radioButton.isSpecify
                  ? html` ${this.renderRadioButton(radioButton, buttonIndex)} `
                  : html`
                      ${this.renderRadioButton(radioButton, buttonIndex)}
                      <md-outlined-text-field
                        class="specifyInput"
                        hidden
                        @input="${this._debounceChangeEvent}"
                        @change="${this._debounceChangeEvent}"
                        .label=${radioButton.text}
                        ?disabled=${this.disabled}
                        .maxLength=${this.question.maxLength || 5000}
                        .pattern="${radioButton.subType === "number"
                          ? "[0-9]"
                          : ""}"
                        type="text"
                        id="structuredQuestion_${this
                          .index}_${buttonIndex}__radioOther"
                      ></md-outlined-text-field>
                    `}
              `
            )}
          </div>
        `
      : nothing;
  }

  renderCheckbox(text: string, buttonIndex: number, useTopLevelId = false) {
    const id = useTopLevelId
      ? `structuredQuestion_${this.index}`
      : `structuredQuestionCheckbox_${this.index}_${buttonIndex}`;
    return html`
      <label class="layout horizontal center-center">
        <md-checkbox
          id="${id}"
          .name="${this.formName || ""}"
          ?disabled="${this.disabled}"
          ?checked=${useTopLevelId && (this.draft === true || this.draft === "true")}
          @change="${this._checkboxChanged}"
        >
        </md-checkbox>
        <div class="checkboxLabel">${text}</div>
      </label>
    `;
  }

  renderCheckboxes() {
    return this.question.checkboxes
      ? html`
          <div
            id="structuredQuestionIntro_${this.index}"
            class="question general checkBoxesLabel"
            ?is-from-new-post="${this.isFromNewPost}"
            ?use-small-font="${this.useSmallFont}"
          >
            ${unsafeHTML(this.textWithLinks)}
          </div>
          <div
            id="structuredQuestion_${this.index}"
            data-type="checkboxes"
            role="group"
            aria-labelledby="structuredQuestionIntro_${this.index}"
            class="layout vertical"
          >
            ${this.question.checkboxes.map(
              (checkbox, buttonIndex) => html`
                ${!checkbox.isSpecify
                  ? html` ${this.renderCheckbox(checkbox.text, buttonIndex)} `
                  : html`
                      ${this.renderCheckbox(checkbox.text, buttonIndex)}
                      <md-outlined-text-field
                        class="specifyInput specifyCheckBox"
                        hidden
                        @input="${this._debounceChangeEvent}"
                        @change="${this._debounceChangeEvent}"
                        .label=${checkbox.text}
                        ?disabled=${this.disabled}
                        .type="${checkbox.subType || "text"}"
                        id="structuredQuestion_${this
                          .index}_${buttonIndex}_checkboxOther"
                      ></md-outlined-text-field>
                    `}
              `
            )}
          </div>
        `
      : nothing;
  }

  //TODO: Get this working
  renderDropdown() {
    return html`
      <md-outlined-select
        id="structuredQuestion_${this.index}"
        .label=${this.textWithIndex}
        ?disabled=${this.disabled}
        ?required=${this.question.required}
        @change=${this._onInput}
      >
        ${this.question.dropdownOptions?.map(option => html`
          <md-select-option .value=${this.choiceValue(option)}
            ?selected=${this.draft === this.choiceValue(option)}>
            <div slot="headline">${option.text}</div>
          </md-select-option>
        `)}
      </md-outlined-select>
    `;
  }

  override render(): TemplateResult | undefined | {} {
    let question: TemplateResult | undefined | {};

    switch (this.questionType) {
      case "textareajson":
      case "textarea":
        question = this.renderTextArea();
        break;
      case "textarealong":
        question = this.renderTextAreaLong();
        break;
      case "numberfield":
      case "textfield":
        question = this.renderTextField();
        break;
      case "textfieldlong":
        question = this.renderTextFieldLong();
        break;
      case "textheader":
        question = this.renderTextHeader();
        break;
      case "textdescription":
        question = this.renderTextDescription();
        break;
      case "checkboxes":
        question = this.renderCheckboxes();
        break;
      case "checkbox":
        question = this.renderCheckbox(this.question.text, 0, true);
        break;
      case "radios":
        question = this.renderRadios();
        break;
      case "seperator":
        question = this.renderSeperator();
        break;
      case "dropdown":
        question = this.renderDropdown();
        break;
    }

    return html`<div>
      ${keyed(this.question.uniqueId ?? this.index, question)}
    </div>`;
  }

  setLongUnFocus() {
    this.longFocus = false;
  }

  setLongFocus() {
    this.longFocus = true;
  }

  get questionType() {
    return YpSurveyHelpers.questionType(this.question);
  }

  get isNumberSubType() {
    return this.question.subType === "number" || this.questionType === "numberfield";
  }

  _keyPressed(event: KeyboardEvent) {
    if (event.which == 13 || event.keyCode == 13) {
      this.fire("yp-goto-next-index", { currentIndex: this.index });
    }
  }

  setRadioEventType(event: KeyboardEvent) {
    if (this._isRadioKeyboardNavigation(event)) {
      this.radioKeypress = true;
      if (this.radioKeypressResetTimer) {
        clearTimeout(this.radioKeypressResetTimer);
      }
      this.radioKeypressResetTimer = setTimeout(() => {
        this.radioKeypressResetTimer = undefined;
        this.radioKeypress = false;
      }, 1000);
    }
  }

  private _isRadioKeyboardNavigation(event: KeyboardEvent) {
    return (
      event.key === "Enter" ||
      event.key === " " ||
      event.key === "Space" ||
      event.key === "Spacebar" ||
      event.key.startsWith("Arrow")
    );
  }

  private _clearRadioKeyboardIntent() {
    if (this.radioKeypressResetTimer) {
      clearTimeout(this.radioKeypressResetTimer);
      this.radioKeypressResetTimer = undefined;
    }
    this.radioKeypress = false;
  }

  private answerChanged(value: YpStructuredAnswer["value"] = this.getAnswer(true)?.value ?? "") {
    this.draft = this.questionType === "checkboxes" ? this.checkedChoices() : value;
    const detail = YpSurveyHelpers.hasPasswordField(this.question) ? {} : { value };
    this.fire("yp-answer-content-changed", detail);
    clearTimeout(this.debunceChangeEventTimer);
    this.debunceChangeEventTimer = setTimeout(() => {
      this.debunceChangeEventTimer = undefined;
      this.fire("yp-answer-content-changed-debounced", detail);
      this._resizeScrollerIfNeeded();
    }, this.debounceTimeMs);
  }

  _debounceChangeEvent(event: Event) {
    event.stopPropagation();
    const value = this.getAnswer(true)?.value ?? "";
    const previous = Array.isArray(this.draft) ? this.draft.join(",") : this.draft;
    if (value !== previous) this.answerChanged(value);
  }

  _onInput(event: Event) {
    event.stopPropagation();
    const value = (event.currentTarget as HTMLInputElement).value;
    if (this.draft !== value) this.answerChanged(value);
  }

  get textWithIndex() {
    return this.question.text;
  }

  get questionAriaLabel() {
    return this._stripHtml(this.textWithIndex);
  }

  _stripHtml(value?: string) {
    if (!value) {
      return undefined;
    }
    const withoutTags = value.replace(/<[^>]*>/g, " ");
    const normalized = withoutTags.replace(/\s+/g, " ").trim();
    return normalized || undefined;
  }

  _getRadioClass() {
    if (
      this.question.subType &&
      this.question.subType === "rating" &&
      !this.isLastRating
    ) {
      return "layout vertical wrap lessBottomMargin";
    } else if (this.question.subType && this.question.subType === "rating") {
      return "layout vertical wrap";
    } else {
      return "layout vertical";
    }
  }

  get textWithLinks() {
    return sanitizeContent(linkifyHtml(this.question.text || "").replace(/\n/g, "<br>"));
  }

  _resizeScrollerIfNeeded() {
    this.fire("resize-scroller");
  }

  checkValidity() {
    if (!this.question.required) {
      return true;
    }

    const answer = this.getAnswer(true);
    if (answer == null) {
      return false;
    }

    const value = answer.value;

    if (typeof value === "string") {
      return value.trim().length > 0 && (!this.isNumberSubType || Number.isFinite(Number(value)));
    }

    if (typeof value === "number") {
      return !isNaN(value);
    }

    if (typeof value === "boolean") {
      return value;
    }

    if (Array.isArray(value as unknown[])) {
      return (value as unknown[]).length > 0;
    }

    return value !== undefined && value !== null;
  }

  get isInputField() {
    return YpSurveyHelpers.isInputField(this.question);
  }

  override focus() {
    const field = this.$$("#structuredQuestion_" + this.index);
    (field?.querySelector<HTMLElement>("md-radio, md-checkbox") ?? field)?.focus();
  }

  cleanValue(value: string) {
    if (value) {
      return value.replace(/,/g, "").replace(/:/g, "");
    } else {
      console.warn("No value for cleanValue");
      return "";
    }
  }

  checkRadioButtonValidity() {
    if (!this.question.required) return true;
    const radio = this.$$("#structuredQuestion_" + this.index) as Radio;

    if (radio.checked) return true;

    let valid = false;

    this.question.radioButtons?.forEach((button, buttonIndex) => {
      const radioButtonElement = this.$$(
        "#structuredQuestionRadioGroup_" + this.index + "_" + buttonIndex
      ) as Radio;
      if (radioButtonElement && radioButtonElement.checked) {
        valid = true;
      }
    });

    return valid;
  }

  private choiceValue(choice: Choice) {
    return choice.originalText ?? choice.text;
  }

  private resolveChoice(options: Choice[], entry: string) {
    // Search all original labels first. A translation can be the original
    // label of a different option, and one entry must select only one choice.
    for (const translated of [false, true]) {
      const label = (option: Choice) => translated ? option.text : this.choiceValue(option);
      const option = options.find(o => entry === label(o)) ??
        options.find(o => o.isSpecify && entry.startsWith(label(o) + ":"));
      if (option) return { option, detail: entry.slice(label(option).length + 1) };
    }
    return undefined;
  }

  private checkedChoices() {
    const selected: string[] = [];
    this.question.checkboxes?.forEach((option, index) => {
      if (this.checkbox(index)?.checked) selected.push(this.withDetail(this.choiceValue(option), index, false));
    });
    return selected;
  }

  private storedCheckboxChoices(text: string, options: Choice[]) {
    // Older answers have no escaping. Prefer the longest known label at
    // each boundary, then consume its optional explanation up to the comma.
    const labels = options.flatMap(option => [this.choiceValue(option), option.text])
      .filter(label => label.includes(",")).sort((a, b) => b.length - a.length);
    if (!labels.length) return text.split(",");
    const entries: string[] = [];
    let start = 0;
    while (start < text.length) {
      const label = labels.find(label => text.startsWith(label, start) &&
        [undefined, ",", ":"].includes(text[start + label.length]));
      const comma = text.indexOf(",", start + (label?.length ?? 0));
      entries.push(text.slice(start, comma < 0 ? text.length : comma));
      if (comma < 0) break;
      start = comma + 1;
    }
    return entries;
  }

  private detailField(index: number, radio: boolean): TextField | null {
    const suffix = radio ? "__radioOther" : "_checkboxOther";
    return this.$$(`#structuredQuestion_${this.index}_${index}${suffix}`) as TextField | null;
  }

  private checkbox(index: number) {
    return this.$$(`#structuredQuestionCheckbox_${this.index}_${index}`) as Checkbox | null;
  }

  private radio(index: number) {
    return this.$$(`#structuredQuestionRadioGroup_${this.index}_${index}`) as Radio | null;
  }

  private withDetail(value: string, index: number, radio: boolean) {
    const detail = this.detailField(index, radio)?.value;
    return detail ? value + ":" + this.cleanValue(detail) : value;
  }

  get selectedSkipTarget() {
    return this.question.radioButtons?.find((_, i) => this.radio(i)?.checked)?.skipTo;
  }

  getDraftAnswer(): StructuredDraftAnswer | undefined {
    const { uniqueId } = this.question;
    if (uniqueId && this.questionType === "checkboxes") {
      return { uniqueId, value: this.checkedChoices() };
    }
    return this.getAnswer(true);
  }

  getAnswer(suppressNotFoundError = false): YpStructuredAnswer | undefined {
    const { uniqueId } = this.question;
    if (!uniqueId) return;
    const value = this.readValue(suppressNotFoundError);
    return value == null ? undefined : { uniqueId, value };
  }

  private readValue(suppressNotFoundError: boolean) {
    const type = this.questionType;
    const item = this.$$("#structuredQuestion_" + this.index);
    if (!item) {
      if (!suppressNotFoundError) console.warn("Missing question input", this.index);
      return;
    }

    let value: YpStructuredAnswer["value"] | undefined;
    if (this.isInputField || type === "dropdown") {
      value = (item as HTMLInputElement).value;
      if (this.isNumberSubType && value?.trim() && Number.isFinite(Number(value))) value = Number(value);
    } else if (type === "radios") {
      this.question.radioButtons?.forEach((option, index) => {
        if (this.radio(index)?.checked) value = this.withDetail(this.choiceValue(option), index, true);
      });
    } else if (type === "checkboxes") {
      const selected = this.checkedChoices();
      if (selected.length) value = selected.join(",");
    } else if (type === "checkbox") {
      value = (item as Checkbox).checked;
    }
    return value;
  }

  setAnswer(value: StructuredDraftAnswer["value"]) {
    const item = this.$$("#structuredQuestion_" + this.index);
    if (!item || value == null) return;
    this.draft = value;
    const text = String(value);
    const type = this.questionType;
    if (this.isInputField) {
      if (this.question.richTextAllowed) (item as YpSimpleHtmlEditor).setRichValue(text);
      else (item as HTMLInputElement).value = text;
    } else if (type === "dropdown") {
      const match = this.resolveChoice(this.question.dropdownOptions ?? [], text);
      if (match) this.draft = this.choiceValue(match.option);
      (item as HTMLSelectElement).value = match ? this.choiceValue(match.option) : "";
    } else if (type === "checkbox") {
      (item as Checkbox).checked = value === true || text === "true" || text === "1";
    } else if (type === "radios" || type === "checkboxes") {
      const radio = type === "radios";
      const options = (radio ? this.question.radioButtons : this.question.checkboxes) ?? [];
      const selected = radio ? [text] : Array.isArray(value) ? value : this.storedCheckboxChoices(text, options);
      const matches = new Map<Choice, string>();
      // Keep each unresolved entry until its translation arrives. Re-reading
      // the visible controls here would lose part of a mixed-language draft.
      const canonical = selected.map(entry => {
        const match = this.resolveChoice(options, entry);
        if (!match) return entry;
        matches.set(match.option, match.detail);
        const label = this.choiceValue(match.option);
        return match.detail ? label + ":" + match.detail : label;
      });
      this.draft = radio ? canonical[0] : canonical;
      options.forEach((option, index) => {
        const control = radio ? this.radio(index) : this.checkbox(index);
        if (!control) return;
        const restored = matches.get(option);
        control.checked = restored !== undefined;
        const detail = this.detailField(index, radio);
        if (detail) {
          detail.hidden = !control.checked;
          // The stored answer strips separators. Keep the raw text and caret
          // when a label change restores the same selection and explanation.
          if (!detail.value || this.cleanValue(detail.value) !== restored) detail.value = restored ?? "";
        }
      });
      if (!radio) this.adjustCheckboxLimit();
    }
  }

  private adjustCheckboxLimit() {
    const boxes = Array.from(this.renderRoot.querySelectorAll<Checkbox>("md-checkbox"));
    const max = this.question.maxLength;
    const full = !!max && boxes.filter(box => box.checked).length >= max;
    for (const box of boxes) box.disabled = this.disabled || (full && !box.checked);
  }

  hide() {
    const item = this.$$("#structuredQuestion_" + this.index);
    if (item) {
      item.hidden = true;

      const introItem = this.$$("#structuredQuestionIntro_" + this.index);
      if (introItem) {
        introItem.hidden = true;
      }
    } else {
      console.error("Can't find question index: " + this.index);
    }
  }

  show() {
    const item = this.$$("#structuredQuestion_" + this.index);
    if (item) {
      item.hidden = false;
      const introItem = this.$$("#structuredQuestionIntro_" + this.index);
      if (introItem) {
        introItem.hidden = false;
      }
    } else {
      console.error("Can't find question index: " + this.index);
    }
  }

  _checkboxChanged(event: Event) {
    event.stopPropagation();
    if (this.questionType === "checkboxes") {
      const box = event.currentTarget as Checkbox;
      const detail = this.detailField(Number(box.id.split("_")[2]), false);
      if (detail) {
        detail.hidden = !box.checked;
        if (box.checked) detail.focus();
      }
      this.adjustCheckboxLimit();
    }
    this.answerChanged();
  }

  _radioChanged(event: Event) {
    event.stopPropagation();
    const triggeredFromKeyboard = this.radioKeypress;
    this._clearRadioKeyboardIntent();
    const control = event.currentTarget as Radio;
    const index = Number(control.id.split("_")[2]);
    const button = this.question.radioButtons?.[index];
    if (!button || !control.checked) return;
    this.answerChanged();
    this.question.radioButtons?.forEach((_, i) => {
      const detail = this.detailField(i, true);
      if (detail) detail.hidden = i !== index;
    });
    if (button.skipTo) {
      this.fire("yp-skip-to-unique-id", { fromId: this.question.uniqueId, toId: button.skipTo });
    } else if (button.isSpecify) {
      this.detailField(index, true)?.focus();
    } else {
      const question = this.question;
      if (!triggeredFromKeyboard) window.setTimeout(() => {
        if (this.isConnected && this.question === question) {
          this.fire("yp-goto-next-index", { currentIndex: this.index });
        }
      });
      const toId = question.radioButtons?.slice().reverse().find(option => option.skipTo)?.skipTo;
      if (toId) this.fire("yp-open-to-unique-id", { fromId: question.uniqueId, toId });
    }
  }

  override disconnectedCallback() {
    this._clearRadioKeyboardIntent();
    clearTimeout(this.debunceChangeEventTimer);
    super.disconnectedCallback();
  }

  override firstUpdated(changes: Map<PropertyKey, unknown>) {
    super.firstUpdated(changes);
    if (this.question.questionIndex === 1 && !this.dontFocusFirstQuestion) this.focus();
  }
}
