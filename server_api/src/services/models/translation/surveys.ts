import farmhash from "farmhash";
import type { ModelRegistry, Table } from "../../../models/types.js";
import type { DbId } from "../../../models/methods.js";
import type { SurveyDone } from "./types.js";

export function installSurveyMethods(
  cache: Table<"AcTranslationCache">,
  models: ModelRegistry,
) {
  cache.addSubOptionsElements = (texts, combined, options) => {
    for (const option of options) {
      const text = option.text || "";
      texts.push(text);
      combined += text;
    }
    return combined;
  };
  cache.addSubOptionsToTranslationStrings = (texts, combined, question) => {
    const options = [
      question.radioButtons,
      question.checkboxes,
      question.dropdownOptions,
    ].find((items) => items?.length);
    return options
      ? cache.addSubOptionsElements(texts, combined, options)
      : combined;
  };
  async function questions(
    groupId: DbId,
    locale: string,
    registration: boolean,
    done: SurveyDone,
  ) {
    try {
      const language = cache.fixUpLanguage(locale);
      const group = await models.Group.findByPk(groupId, {
        attributes: ["id", "configuration"],
        rejectOnEmpty: true,
      });
      const items = registration
        ? group.configuration?.registrationQuestionsJson
        : group.configuration?.structuredQuestionsJson;
      if (!items?.length) return done(null, []);
      const texts: string[] = [];
      let combined = "";
      for (const question of items) {
        const text = question.text || "";
        texts.push(text);
        combined += text;
        if (["radios", "checkboxes", "dropdown"].includes(question.type))
          combined = cache.addSubOptionsToTranslationStrings(
            texts,
            combined,
            question,
          );
      }
      const key = [
        registration ? "GroupRegQuestions" : "GroupQuestions",
        group.id,
        language,
        farmhash.hash32(combined),
      ].join("-");
      cache.getSurveyTranslations(key, texts, language, null, done);
    } catch (error) {
      done(error);
    }
  }
  cache.getRegistrationQuestionTranslations = (id, language, done) =>
    questions(id, language, true, done);
  cache.getSurveyQuestionTranslations = (id, language, done) =>
    questions(id, language, false, done);
  cache.getSurveyAnswerTranslations = async (id, locale, done) => {
    try {
      const language = cache.fixUpLanguage(locale);
      const post = await models.Post.unscoped().findByPk(id, {
        attributes: ["id", "public_data", "language"],
        rejectOnEmpty: true,
      });
      const answers = post.public_data?.structuredAnswersJson;
      if (!answers?.length) return done(null, []);
      const texts = answers.map((answer) => String(answer.value ?? ""));
      const key = [
        "PostAnswer",
        post.id,
        language,
        farmhash.hash32(texts.join("")),
      ].join("-");
      cache.getSurveyTranslations(key, texts, language, post, done);
    } catch (error) {
      done(error);
    }
  };
  cache.getSurveyTranslations = async (
    index_key,
    texts,
    language,
    post,
    done,
  ) => {
    let result: string[];
    try {
      const stored = await cache.findOne({ where: { index_key } });
      if (stored) result = JSON.parse(stored.content);
      else {
        const [translations, info] =
          await cache.getSurveyTranslationsFromGoogle(texts, language);
        result = translations ?? [];
        if (result.length) {
          await cache.create({ index_key, content: JSON.stringify(result) });
          const detected = info.data?.translations?.[0]?.detectedSourceLanguage;
          if (post && detected) await post.update({ language: detected });
        }
      }
    } catch (error) {
      return done(error);
    }
    done(null, result);
  };
}
