import { v2 } from "@google-cloud/translate";
import { Model } from "sequelize";
import type { Table } from "../../../models/types.js";
import type { SurveyResult, TranslationSource } from "./types.js";

function googleClient() {
  const credentials = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  if (!credentials) throw new Error("No google credentials found");
  return new v2.Translate({
    credentials: JSON.parse(credentials),
    projectId: process.env.GOOGLE_TRANSLATE_PROJECT_ID || undefined,
  });
}

export function installProviders(cache: Table<"AcTranslationCache">) {
  async function useFallback(language: string) {
    if (!process.env.OPENAI_API_KEY) return false;
    cache.ypLanguages ??= (
      await import("../../../utils/ypLanguages.js")
    ).YpLanguages;
    return cache.ypLanguages.isoCodesNotInGoogleTranslate.includes(language);
  }
  async function llm() {
    if (!cache.llmTranslation) {
      const { YpLlmTranslation } = await import("../../llms/llmTranslation.js");
      cache.llmTranslation ??= new YpLlmTranslation();
    }
    return cache.llmTranslation;
  }
  async function store(
    type: string,
    index_key: string,
    content: string,
    source: TranslationSource,
    language?: string,
  ) {
    await cache.create({ index_key, content });
    if (!language || !(source instanceof Model)) return;
    if (
      type === "postTranscriptContent" ||
      type === "pointAdminCommentContent"
    ) {
      source.set(
        type === "postTranscriptContent"
          ? "public_data.transcript.language"
          : "public_data.admin_comment.language",
        language,
      );
      await source.save();
    } else if (cache.allowedTextTypesForSettingLanguage.includes(type)) {
      await source.update({ language });
    }
  }

  cache.getSurveyTranslationsFromLlmFallback = async (texts, language) => {
    const translated = await (await llm()).getListTranslation(language, texts);
    if (!translated) throw new Error("No translations");
    return [translated, { detectedSourceLanguage: language }];
  };
  cache.getSurveyTranslationsFromGoogle = async (texts, language) => {
    if (await useFallback(language))
      return cache.getSurveyTranslationsFromLlmFallback(texts, language);
    const api = googleClient();
    const translated: string[] = [];
    let info: SurveyResult[1] = {};
    for (let offset = 0; offset < texts.length; offset += 128) {
      const [chunk, metadata] = await api.translate(
        texts.slice(offset, offset + 128),
        language,
      );
      translated.push(...chunk);
      if (offset === 0) info = metadata;
    }
    return [translated, info];
  };
  cache.getTranslationFromGoogle = async (
    type,
    key,
    text,
    language,
    source,
    done,
  ) => {
    let content: string;
    try {
      if (await useFallback(language))
        return cache.llmGoogleTranslateFallback(
          type,
          key,
          text,
          language,
          source,
          done,
        );
      const [, metadata] = await googleClient().translate(text, language);
      const translation = (metadata as SurveyResult[1]).data?.translations?.[0];
      if (!translation?.translatedText) return done("No translations");
      content = translation.translatedText;
      await store(
        type,
        key,
        content,
        source,
        translation.detectedSourceLanguage,
      );
    } catch (error) {
      return done(error);
    }
    done(null, { content });
  };
  cache.llmGoogleTranslateFallback = async (
    type,
    key,
    text,
    language,
    source,
    done,
  ) => {
    let content: string | null | undefined;
    try {
      content = await (await llm()).getOneTranslation(language, text);
      if (!content) return done("No translations");
      await store(type, key, content, source, language);
    } catch (error) {
      return done(error);
    }
    done(null, { content });
  };
  cache.getAoiTranslationFromLlm = async (
    type,
    key,
    text,
    language,
    source,
    done,
  ) => {
    if (!process.env.OPENAI_API_KEY) return done("No LLM to translate with");
    let content: string | null | undefined;
    try {
      const api = await llm();
      switch (type) {
        case "aoiChoiceContent":
          content = await api.getChoiceTranslation(language, text);
          break;
        case "aoiQuestionName":
          content = await api.getQuestionTranslation(language, text);
          break;
        case "aoiWelcomeHtml":
        case "domainWelcomeHtml":
          content = await api.getHtmlTranslation(language, text);
          break;
        case "aoiWelcomeMessage":
          content = await api.getOneTranslation(language, text);
          break;
      }
      if (!content) return done("No translations");
      await store(type, key, content, source);
    } catch (error) {
      return done(error);
    }
    done(null, { content });
  };
}
