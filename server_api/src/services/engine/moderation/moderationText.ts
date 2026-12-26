import models from "../../../models/index.cjs";
import type { TranslationSource } from "../../models/translation/types.js";
import type {
  Post,
  Point,
  Community,
  Group,
} from "../../../models/instances.js";
import { resultOf } from "../../../utils/callback.js";

async function translate(source: TranslationSource, textType: string) {
  const result = await resultOf<{ content: string | null }>((done) =>
    models.AcTranslationCache.getTranslation(
      { query: { textType, targetLanguage: "en" } },
      source,
      done,
    ),
  );
  return result?.content;
}
export async function moderationText(model: Post | Point | Group | Community) {
  if ("post_status_change_id" in model) return translate(model, "pointContent");
  if ("official_status" in model) {
    const [name, body, transcript, answers] = await Promise.all([
      translate(model, "postName"),
      translate(model, "postContent"),
      model.public_data?.transcript?.text
        ? translate(model, "postTranscriptContent")
        : null,
      model.public_data?.structuredAnswersJson?.length
        ? resultOf<string[]>((done) =>
            models.AcTranslationCache.getSurveyAnswerTranslations(
              model.id,
              "en",
              done,
            ),
          )
        : null,
    ]);
    return [name, body, transcript, answers?.join(". ")]
      .filter(Boolean)
      .join(" ");
  }
  const kind = "objectives" in model ? "group" : "community";
  return (
    await Promise.all([
      translate(model, kind + "Name"),
      translate(model, kind + "Content"),
    ])
  )
    .filter(Boolean)
    .join(" ");
}
