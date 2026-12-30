import type { Transaction } from "sequelize";
import models from "../../models/index.cjs";
import type { Done } from "../../models/methods.js";
import { resultOf } from "../../utils/callback.js";
import {
  contentId,
  currentText,
  listSources,
  locale,
  scopedAnswers,
  TranslationError,
  type Scope,
} from "../models/translation/editor.js";
import { questionTexts, translationKey } from "../models/translation/keys.js";

export async function translatedTexts(scope: Scope, target: unknown) {
  const language = locale(target);
  const { items, group } = await listSources(scope, language);
  if (!group) return { items };
  const cache = models.AcTranslationCache;
  const surveyQuestionTranslations = group.configuration
    ?.structuredQuestionsJson?.length
    ? await resultOf<string[]>((done) =>
        cache.getSurveyQuestionTranslations(group.id, language, done),
      )
    : undefined;
  const registrationQuestionTranslations = group.configuration
    ?.registrationQuestionsJson?.length
    ? await resultOf<string[]>((done) =>
        cache.getRegistrationQuestionTranslations(group.id, language, done),
      )
    : undefined;
  return {
    items,
    surveyQuestionTranslations,
    registrationQuestionTranslations,
  };
}

export async function storeTranslation(
  index_key: string,
  content: string,
  transaction?: Transaction,
) {
  const [count] = await models.AcTranslationCache.update(
    { content },
    { where: { index_key }, transaction },
  );
  if (!count)
    await models.AcTranslationCache.create(
      { index_key, content },
      { transaction },
    );
}

// The offline cloning scripts still pass an error-first callback.
type Edit = Pick<
  YpTranslationTextData,
  "textType" | "contentId" | "targetLocale" | "content" | "translatedText"
>;
export function updateTranslation(item: Edit, done: Done) {
  const key = translationKey(
    item.textType,
    item.contentId,
    item.targetLocale,
    item.content,
  );
  storeTranslation(key, item.translatedText).then(() => done(), done);
}

function checkTexts(values: unknown, count: number) {
  if (
    !Array.isArray(values) ||
    values.length !== count ||
    !values.every((v) => typeof v === "string")
  )
    throw new TranslationError(400, "Invalid translation list");
  return JSON.stringify(values);
}

export async function editText(scope: Scope, body: Partial<Edit>) {
  const { textType, content, translatedText } = body;
  const id = contentId(body.contentId);
  const language = locale(body.targetLocale);
  if (
    typeof content !== "string" ||
    typeof translatedText !== "string" ||
    typeof textType !== "string"
  )
    throw new TranslationError(400, "Missing translation fields");
  await models.sequelize.transaction(async (transaction) => {
    let value = translatedText;
    if (textType === "PostAnswer") {
      const texts = await scopedAnswers(scope, id, transaction);
      if (!texts.length || texts.join("") !== content)
        throw new TranslationError(409, "Survey answers changed");
      let answers: unknown;
      try {
        answers = JSON.parse(translatedText);
      } catch {
        answers = null;
      }
      // Only a list is structured input. A single textarea can contain
      // literal JSON, including numbers, quotes, whitespace and null.
      value = checkTexts(
        Array.isArray(answers) ? answers : [translatedText],
        texts.length,
      );
    } else if (
      (await currentText(scope, textType, id, transaction)) !== content
    )
      throw new TranslationError(409, "Original text changed");
    await storeTranslation(
      translationKey(textType, id, language, content),
      value,
      transaction,
    );
  });
}

export async function editStructured(
  groupId: number,
  body: Record<string, unknown>,
) {
  const { type, questions, translations } = body;
  const language = locale(body.targetLocale);
  if (typeof type !== "string" || !type)
    throw new TranslationError(400, "Missing translation type");
  await models.sequelize.transaction(async (transaction) => {
    if (type.startsWith("PostAnswer-")) {
      const id = contentId(type.split("-")[1]);
      const texts = await scopedAnswers(
        { kind: "group", id: groupId },
        id,
        transaction,
      );
      const key = translationKey("PostAnswer", id, language, texts.join(""));
      if (!texts.length || key !== type)
        throw new TranslationError(409, "Survey answers changed");
      await storeTranslation(
        key,
        checkTexts(translations, texts.length),
        transaction,
      );
      return;
    }
    const group = await models.Group.findByPk(groupId, {
      attributes: ["id", "configuration"],
      transaction,
      lock: true,
    });
    if (!group) throw new TranslationError(404, "Group not found");
    const registration = type === "registration";
    const texts = questionTexts(
      registration
        ? group.configuration?.registrationQuestionsJson
        : group.configuration?.structuredQuestionsJson,
    );
    if (
      !texts.length ||
      !Array.isArray(questions) ||
      questions.length !== texts.length ||
      !texts.every((text, i) => text === questions[i])
    )
      throw new TranslationError(409, "Survey questions changed");
    const key = translationKey(
      registration ? "GroupRegQuestions" : "GroupQuestions",
      groupId,
      language,
      texts.join(""),
    );
    await storeTranslation(
      key,
      checkTexts(translations, texts.length),
      transaction,
    );
  });
}
