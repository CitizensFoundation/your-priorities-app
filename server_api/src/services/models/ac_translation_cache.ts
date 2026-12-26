import { translationKey } from "./translation/keys.js";
import { Model } from "sequelize";
import type { BackendSequelize, ColumnTypes } from "../../models/types.js";
import {
  getContentToTranslate,
  fixUpLanguage,
  llmFields,
} from "./translation/content.js";
import { installSurveyMethods } from "./translation/surveys.js";
import { installProviders } from "./translation/providers.js";

export default function defineAcTranslationCache(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const AcTranslationCache = sequelize.define(
    "AcTranslationCache",
    {
      index_key: { type: DataTypes.STRING, allowNull: false },
      content: { type: DataTypes.TEXT, allowNull: false },
    },
    {
      indexes: [
        {
          name: "main_index",
          fields: ["index_key"],
        },
      ],

      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "translation_cache",
    },
  );

  AcTranslationCache.translationModelName = "gpt-4o";
  AcTranslationCache.translationMaxTokens = 2048;
  AcTranslationCache.translationTemperature = 0.7;

  AcTranslationCache.allowedTextTypesForSettingLanguage = [
    "pointContent",
    "postName",
    "postContent",
    "groupName",
    "groupContent",
    "communityName",
    "communityContent",
    "domainName",
    "domainContent",
    "domainWelcomeHtml",
    "statusChangeContent",
    "aoiChoiceContent",
    "aoiQuestionName",
  ];

  AcTranslationCache.getContentToTranslate = getContentToTranslate;
  AcTranslationCache.fixUpLanguage = fixUpLanguage;
  installSurveyMethods(AcTranslationCache, sequelize.models);
  installProviders(AcTranslationCache);

  AcTranslationCache.getTranslation = async (req, source, done) => {
    const type = req.query.textType;
    const locale = req.query.targetLanguage;
    if (typeof type !== "string" || typeof locale !== "string")
      return done(new Error("Invalid translation request"));
    const text = await AcTranslationCache.getContentToTranslate(req, source);
    if (!text || text.length <= 1 || !Number.isNaN(Number(text))) {
      if (source.language || llmFields.has(type) || !(source instanceof Model))
        return done();
      try {
        await source.update({ language: "??" });
      } catch (error) {
        return done(error);
      }
      return done(null, { content: text });
    }
    const language = fixUpLanguage(locale);
    const key = translationKey(type, String(source.id), locale, text);
    let stored;
    try {
      stored = await AcTranslationCache.findOne({ where: { index_key: key } });
    } catch (error) {
      return done(error);
    }
    if (stored) return done(null, { content: stored.content });
    const translate = llmFields.has(type)
      ? AcTranslationCache.getAoiTranslationFromLlm
      : AcTranslationCache.getTranslationFromGoogle;
    return translate(type, key, text, language, source, done);
  };
  return AcTranslationCache;
}
