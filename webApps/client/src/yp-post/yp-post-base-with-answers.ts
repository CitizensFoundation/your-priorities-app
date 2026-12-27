import { property } from "lit/decorators.js";
import type { YpBaseElement } from "../common/yp-base-element.js";
import { textFromFormattedContent } from "../common/sanitizeContent.js";
import { YpSurveyHelpers } from "../yp-survey/YpSurveyHelpers.js";

type Constructor<T> = new (...args: any[]) => T;

export declare class YpPostBaseWithAnswersInterface {
  autoTranslate: boolean;
  translatedQuestions?: YpStructuredQuestionData[];
  translatedAnswers?: YpStructuredAnswer[];
  post?: YpPostData;
  readonly structuredAnswersFormatted: string;
  readonly structuredAnswerSummary: string;
  getIndexTranslationKey(textType: string): string;
}

interface Translation {
  key: string;
  source: string;
  questions: YpStructuredQuestionData[];
  answers: YpStructuredAnswer[];
}

// Retain a translation only while the original post is still referenced.
const translations = new WeakMap<YpPostData, Translation>();

function asText(value: unknown) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function jsonToHtml(value: unknown): string {
  if (Array.isArray(value)) {
    return `<ul>${value.map(item => `<li>${jsonToHtml(item)}</li>`).join("")}</ul>`;
  }
  if (value && typeof value === "object") {
    return Object.entries(value)
      .map(([key, entry]) => `<div><b>${asText(key)}</b></div><div>${jsonToHtml(entry)}</div>`)
      .join("");
  }
  return asText(value);
}

export const YpPostBaseWithAnswers = <T extends Constructor<YpBaseElement>>(superClass: T) => {
  class YpPostBaseWithAnswersElement extends superClass {
    @property({ attribute: false }) translatedQuestions?: YpStructuredQuestionData[];
    @property({ attribute: false }) translatedAnswers?: YpStructuredAnswer[];
    @property({ type: Boolean }) autoTranslate = false;
    @property({ type: Object }) post?: YpPostData;

    private request?: AbortController;
    private needsTranslation = true;

    override connectedCallback() {
      super.connectedCallback();
      this.autoTranslate = !!window.appGlobals.autoTranslate;
      this.addGlobalListener("yp-auto-translate", (event: CustomEvent<boolean>) => {
        this.autoTranslate = event.detail;
      });
      this.addGlobalListener("yp-logged-in", () => {
        this.needsTranslation = true;
        this.requestUpdate();
      });
      this.needsTranslation = true;
      if (this.hasUpdated) this.requestUpdate();
    }

    override disconnectedCallback() {
      this.request?.abort();
      super.disconnectedCallback();
    }

    protected override willUpdate(changes: Map<PropertyKey, unknown>) {
      super.willUpdate(changes);
      if (this.needsTranslation || changes.has("post") || changes.has("language") || changes.has("autoTranslate")) {
        this.needsTranslation = false;
        void this._getSurveyTranslationsIfNeeded();
      }
    }

    getIndexTranslationKey(textType: string) {
      return JSON.stringify([textType, window.appUser?.user?.id, this.post?.id, this.language]);
    }

    async _getSurveyTranslationsIfNeeded() {
      this.request?.abort();
      this.translatedQuestions = this.translatedAnswers = undefined;
      const { post, language } = this;
      const questions = post?.Group?.configuration?.structuredQuestionsJson;
      const answers = post?.public_data?.structuredAnswersJson;
      if (!this.isConnected || !this.autoTranslate || !post || !language ||
          language === post.language || !questions?.length || !answers?.length) return;

      const key = this.getIndexTranslationKey("survey");
      const source = JSON.stringify([questions, answers]);
      const cached = translations.get(post);
      if (cached?.key === key && cached.source === source) {
        this.translatedQuestions = cached.questions;
        this.translatedAnswers = cached.answers;
        return;
      }

      const request = this.request = new AbortController();
      try {
        const response = await window.serverApi.getSurveyTranslations(post, language, request.signal);
        if (request.signal.aborted || this.post !== post || !this.autoTranslate ||
            key !== this.getIndexTranslationKey("survey") || !Array.isArray(response) ||
            source !== JSON.stringify([post.Group.configuration.structuredQuestionsJson,
              post.public_data?.structuredAnswersJson])) return;

        const translated = YpSurveyHelpers.translatedQuestions(questions, response[0]);
        const values = response[1];
        if (!translated || !Array.isArray(values) || values.length !== answers.length ||
            !values.every(value => typeof value === "string")) return;

        this.translatedQuestions = translated;
        this.translatedAnswers = answers.map((answer, index) => {
          if (!answer || typeof answer.value !== "string" || !answer.value.trim() || !values[index]) return answer;
          return { ...answer, value: values[index] };
        });
        translations.set(post, { key, source, questions: translated, answers: this.translatedAnswers });
      } catch (error) {
        if (!request.signal.aborted) console.warn("Survey translation unavailable", error);
      }
    }

    get structuredAnswerSummary() {
      return this.formatAnswers(true);
    }

    get structuredAnswersFormatted() {
      return this.formatAnswers(false);
    }

    private formatAnswers(preview: boolean) {
      const questions = this.translatedQuestions ?? this.post?.Group?.configuration?.structuredQuestionsJson;
      const answers = this.translatedAnswers ?? this.post?.public_data?.structuredAnswersJson;
      if (!questions?.length || !answers?.length) return "";

      const byId = new Map<string, YpStructuredQuestionData>();
      const before = new Map<string, string>();
      const after = new Map<string, string>();
      for (const question of questions) {
        if (!question || question.hiddenToUser) continue;
        if (question.uniqueId) byId.set(question.uniqueId, question);
        else {
          if (question.showBeforeAnswerId) before.set(question.showBeforeAnswerId, question.text);
          if (question.showAfterAnswerId) after.set(question.showAfterAnswerId, question.text);
        }
      }

      let output = "";
      for (const answer of answers) {
        if (!answer || answer.value == null || answer.value === "") continue;
        const question = byId.get(answer.uniqueId);
        if (!question) continue;
        const text = typeof answer.value === "boolean"
          ? this.t(answer.value ? "yes" : "no") : String(answer.value);
        if (preview) {
          const label = textFromFormattedContent(question.text);
          const answerText = question.richTextAllowed ? textFromFormattedContent(text) : text;
          output += `${label}: ${answerText} `;
          if (output.length > 272) break;
          continue;
        }
        const intro = before.get(answer.uniqueId);
        const outro = after.get(answer.uniqueId);
        if (intro) output += intro + "\n\n";
        output += `<b>${asText(question.text)}</b>\n`;
        if (question.type === "textAreaJson") {
          try {
            output += jsonToHtml(JSON.parse(text));
          } catch {
            output += asText(text);
          }
        } else {
          output += question.richTextAllowed ? text : asText(text);
        }
        output += "\n\n";
        if (outro) output += outro + "\n\n";
      }
      return output.trimEnd();
    }
  }
  return YpPostBaseWithAnswersElement as Constructor<YpPostBaseWithAnswersInterface> & T;
};
