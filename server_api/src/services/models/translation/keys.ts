import farmhash from "farmhash";
import type { DbId } from "../../../models/methods.js";

export function fixUpLanguage(language: string) {
  const locale = language.replace("_", "-");
  if (locale === "sr-latin" || locale === "sr-Latn") return "sr-Latn";
  if (locale === "zh-CN" || locale === "zh-TW") return locale;
  return locale.split("-")[0];
}

export function translationKey(
  type: string,
  id: DbId,
  locale: string,
  text: string,
) {
  return [type, id, fixUpLanguage(locale), farmhash.hash32(text)].join("-");
}

export function questionTexts(items?: YpStructuredQuestionData[] | null) {
  const result: string[] = [];
  for (const question of items ?? []) {
    result.push(question.text || "");
    if (["radios", "checkboxes", "dropdown"].includes(question.type)) {
      const options = [
        question.radioButtons,
        question.checkboxes,
        question.dropdownOptions,
      ].find((values) => values?.length);
      for (const option of options ?? []) result.push(option.text || "");
    }
  }
  return result;
}

export function answerTexts(answers?: YpStructuredAnswer[] | null) {
  return (answers ?? []).map((answer) => String(answer.value ?? ""));
}
