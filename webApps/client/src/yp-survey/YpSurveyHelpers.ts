import type { ReactiveController, ReactiveControllerHost } from "lit";

const inputTypes = new Set([
  "textfield", "textfieldlong", "textarea", "textarealong", "textareajson", "numberfield",
]);
const answerTypes = new Set([...inputTypes, "checkbox", "checkboxes", "radios", "dropdown"]);

export class YpSurveyHelpers {
  // Existing JSON forms use different casing for the same control.
  static questionType(question: YpStructuredQuestionData) {
    return question.type?.toLowerCase() || "textarea";
  }

  static hasPasswordField(question?: YpStructuredQuestionData) {
    // A detail is embedded in the same answer as its sibling choices.
    const passwordDetail = (option: YpCheckboxData) =>
      option.isSpecify && option.subType?.toLowerCase() === "password";
    return question?.subType?.toLowerCase() === "password" ||
      !!question?.checkboxes?.some(passwordDetail) || !!question?.radioButtons?.some(passwordDetail);
  }

  static isInputField(question: YpStructuredQuestionData) {
    return inputTypes.has(this.questionType(question));
  }

  static isAnswerQuestion(question: YpStructuredQuestionData) {
    return !!question?.type && answerTypes.has(this.questionType(question));
  }

  // The current API emits options only for exact lowercase types. When a
  // question has several option arrays, it uses the first nonempty one.
  private static choiceKey(question: YpStructuredQuestionData, normalized: boolean) {
    const type = normalized ? this.questionType(question) : question.type;
    if (type !== "radios" && type !== "checkboxes" && type !== "dropdown") return;
    if (question.radioButtons?.length) return "radioButtons";
    if (question.checkboxes?.length) return "checkboxes";
    if (question.dropdownOptions?.length) return "dropdownOptions";
    return;
  }

  static getQuestionLengthWithSubOptions(questions: YpStructuredQuestionData[], normalized = false) {
    return questions.reduce((length, question) => {
      const key = this.choiceKey(question, normalized);
      return length + 1 + (key ? question[key]!.length : 0);
    }, 0);
  }

  static translatedQuestions(questions: YpStructuredQuestionData[], labels: unknown) {
    if (!Array.isArray(labels) || !labels.every(text => typeof text === "string")) return;
    // Accept responses with translated mixed-case choices too, but only
    // when they cover every choice so later labels cannot shift.
    const normalized = labels.length !== this.getQuestionLengthWithSubOptions(questions);
    if (normalized && labels.length !== this.getQuestionLengthWithSubOptions(questions, true)) return;
    let index = 0;
    const translated = <T extends { text: string }>(item: T) => ({
      ...item, originalText: item.text, text: labels[index++] || item.text,
    });
    return questions.map(question => {
      const copy = translated(question);
      const key = this.choiceKey(question, normalized);
      if (key) copy[key] = question[key]!.map(translated);
      return copy;
    });
  }
}

type QuestionHost = ReactiveControllerHost & {
  autoTranslate: boolean;
  group?: YpGroupData;
  language: string;
  translatedQuestions?: YpStructuredQuestionData[];
};

// Both the registration and idea forms can be reused for another group.
// Bind the response to the questions and language which requested it.
export class QuestionTranslations implements ReactiveController {
  private request?: AbortController;
  private current?: { group: YpGroupData; language: string; questions: YpStructuredQuestionData[] };

  constructor(private host: QuestionHost, private kind: "registration" | "idea") {
    host.addController(this);
  }

  hostConnected() {
    this.host.autoTranslate = !!window.appGlobals.autoTranslate;
    this.host.requestUpdate();
  }

  hostDisconnected() {
    this.request?.abort();
    this.current = undefined;
  }

  hostUpdate() {
    const { group, language, autoTranslate } = this.host;
    const questions = this.kind === "registration" ? group?.configuration?.registrationQuestionsJson
      : group?.configuration?.structuredQuestionsJson;
    if (!group || !autoTranslate || !language || language === group.language || !questions?.length) {
      this.request?.abort();
      this.current = this.host.translatedQuestions = undefined;
      return;
    }
    if (this.current?.group === group && this.current.language === language &&
        this.current.questions === questions) return;
    this.request?.abort();
    this.current = { group, language, questions };
    this.host.translatedQuestions = undefined;
    this.request = new AbortController();
    void this.load(group, language, questions, this.request.signal);
  }

  private async load(group: YpGroupData, language: string, questions: YpStructuredQuestionData[], signal: AbortSignal) {
    try {
      const labels = this.kind === "registration"
        ? await window.serverApi.getTranslatedRegistrationQuestions(group.id, language, signal)
        : await window.serverApi.getSurveyQuestionsTranslations(group, language, signal);
      if (!signal.aborted && this.host.group === group && this.host.language === language && this.host.autoTranslate) {
        this.host.translatedQuestions = YpSurveyHelpers.translatedQuestions(questions, labels);
      }
    } catch (error) {
      if (!signal.aborted) console.warn("Question translations unavailable", error);
    }
  }
}
