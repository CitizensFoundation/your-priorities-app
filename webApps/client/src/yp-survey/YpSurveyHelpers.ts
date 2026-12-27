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

  static isInputField(question: YpStructuredQuestionData) {
    return inputTypes.has(this.questionType(question));
  }

  static isAnswerQuestion(question: YpStructuredQuestionData) {
    return !!question?.type && answerTypes.has(this.questionType(question));
  }

  private static options(question: YpStructuredQuestionData) {
    switch (this.questionType(question)) {
      case "radios": return question.radioButtons;
      case "checkboxes": return question.checkboxes;
      case "dropdown": return question.dropdownOptions;
      default: return;
    }
  }

  static getQuestionLengthWithSubOptions(questions: YpStructuredQuestionData[]) {
    return questions.reduce((length, question) =>
      length + 1 + (this.options(question)?.length ?? 0), 0);
  }

  // The API flattens each question followed by its choices. Require the
  // complete list so that a missing choice never shifts later labels.
  static translatedQuestions(questions: YpStructuredQuestionData[], labels: unknown) {
    if (!Array.isArray(labels) || labels.length !== this.getQuestionLengthWithSubOptions(questions) ||
        !labels.every(text => typeof text === "string")) return;
    let index = 0;
    const translated = <T extends { text: string }>(item: T) => ({
      ...item, originalText: item.text, text: labels[index++] || item.text,
    });
    return questions.map(question => {
      const copy = translated(question);
      switch (this.questionType(question)) {
        case "radios": copy.radioButtons = question.radioButtons?.map(translated); break;
        case "checkboxes": copy.checkboxes = question.checkboxes?.map(translated); break;
        case "dropdown": copy.dropdownOptions = question.dropdownOptions?.map(translated); break;
      }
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
