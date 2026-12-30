import type { Editable } from "../../../models/queries.js";
import type { Request } from "express";
import type { YpLlmTranslation } from "../../llms/llmTranslation.js";
import type { YpLanguages } from "../../../utils/ypLanguages.js";
import type { DbId, Done } from "../../../models/methods.js";
import type { Post } from "../../../models/instances.js";

export type TranslationRequest = Pick<Request, "query"> &
  Partial<Pick<Request, "params">>;

// Some requests translate remote choices without a local record. The local
// models otherwise supply different subsets of these attributes and joins.
export interface TranslationSource {
  id?: DbId;
  name?: string | null;
  description?: string | null;
  content?: string | null;
  objectives?: string | null;
  language?: string | null;
  PointRevisions?: { content: string }[];
  configuration?: object | null;
  public_data?: object | null;
  Group?: { id?: DbId; configuration?: object | null } | null;
  custom_rating_index?: DbId;
}
export type TranslationDone = Done<{ content: string | null }>;
export type SurveyDone = Done<string[]>;
export type SurveyResult = [
  string[],
  {
    detectedSourceLanguage?: string;
    data?: {
      translations?: {
        detectedSourceLanguage?: string;
        translatedText?: string;
      }[];
    };
  },
];
type SurveyLookup = (id: DbId, language: string, done: SurveyDone) => void;
type SurveyTranslator = (
  texts: string[],
  language: string,
) => Promise<SurveyResult>;
type TextTranslator = (
  type: string,
  key: string,
  content: string,
  language: string,
  source: TranslationSource,
  done: TranslationDone,
) => Promise<void>;

export interface TranslationMethods {
  translationModelName: string;
  translationMaxTokens: number;
  translationTemperature: number;
  allowedTextTypesForSettingLanguage: string[];
  ypLanguages?: typeof YpLanguages;
  llmTranslation?: YpLlmTranslation;
  fixUpLanguage(language: string): string;
  getContentToTranslate(
    req: TranslationRequest,
    source: TranslationSource,
  ): Promise<string | null>;
  addSubOptionsElements(
    texts: string[],
    combined: string,
    options: { text?: string }[],
  ): string;
  addSubOptionsToTranslationStrings(
    texts: string[],
    combined: string,
    question: YpStructuredQuestionData,
  ): string;
  getSurveyAnswerTranslations: SurveyLookup;
  getSurveyQuestionTranslations: SurveyLookup;
  getRegistrationQuestionTranslations: SurveyLookup;
  getSurveyTranslations(
    indexKey: string,
    texts: string[],
    language: string,
    saveLanguageToModel: Editable<Post> | null,
    done: SurveyDone,
  ): void;
  getSurveyTranslationsFromGoogle: SurveyTranslator;
  getSurveyTranslationsFromLlmFallback: SurveyTranslator;
  getTranslationFromGoogle: TextTranslator;
  llmGoogleTranslateFallback: TextTranslator;
  getAoiTranslationFromLlm: TextTranslator;
  getTranslation(
    req: TranslationRequest,
    source: TranslationSource,
    done: TranslationDone,
  ): Promise<void>;
}
