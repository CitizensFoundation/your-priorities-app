import log from "../../../utils/loggerTs.js";
import type { TranslationRequest, TranslationSource } from "./types.js";

const groupTextFields = new Set([
  "alternativeTextForNewIdeaButton",
  "alternativeTextForNewIdeaButtonClosed",
  "alternativeTextForNewIdeaButtonHeader",
  "alternativeTextForNewIdeaSaveButton",
  "customCategoryQuestionText",
  "urlToReviewActionText",
  "customThankYouTextNewPosts",
  "customTitleQuestionText",
  "customFilterText",
  "customAdminCommentsTitle",
  "alternativePointForHeader",
  "customTabTitleNewLocation",
  "alternativePointAgainstHeader",
  "alternativePointForLabel",
  "alternativePointAgainstLabel",
]);
export const llmFields = new Set([
  "aoiChoiceContent",
  "aoiQuestionName",
  "aoiWelcomeHtml",
  "domainWelcomeHtml",
  "aoiWelcomeMessage",
]);

async function pairwiseText(req: TranslationRequest, choice: boolean) {
  const { PAIRWISE_API_HOST, PAIRWISE_USERNAME, PAIRWISE_PASSWORD } =
    process.env;
  const id = req.params?.extraId;
  const path = choice
    ? "/choices/" + id + ".json?question_id=" + req.params?.questionId
    : "/questions/" + id + ".json";
  const result = await fetch(PAIRWISE_API_HOST + path, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization:
        "Basic " +
        Buffer.from(PAIRWISE_USERNAME + ":" + PAIRWISE_PASSWORD).toString(
          "base64",
        ),
    },
  });
  if (!result.ok) return null;
  const item = (await result.json()) as { data: string; name: string } | null;
  if (!item) return choice ? "No translation" : null;
  return choice
    ? (JSON.parse(item.data) as { content: string }).content
    : item.name;
}

interface PublicText {
  tags?: string;
  admin_comment?: { text?: string };
  transcript?: { text?: string };
}
interface ConfigText {
  [field: string]: unknown;
  welcomeHtmlInsteadOfCommunitiesList?: string;
  allOurIdeas?: {
    earl?: {
      configuration?: { welcome_message?: string; welcome_html?: string };
    };
  };
}

export async function getContentToTranslate(
  req: TranslationRequest,
  source: TranslationSource,
): Promise<string | null> {
  const type = req.query.textType;
  const data = source.public_data as PublicText | null;
  const config = source.configuration as ConfigText | null;
  try {
    switch (type) {
      case "aoiChoiceContent":
      case "aoiQuestionName":
        return await pairwiseText(req, type === "aoiChoiceContent");
      case "postName":
      case "domainName":
      case "communityName":
      case "categoryName":
      case "groupName":
        return source.name ?? null;
      case "postContent":
      case "domainContent":
      case "communityContent":
        return source.description ?? null;
      case "pointContent":
        return source.PointRevisions?.at(-1)?.content ?? null;
      case "statusChangeContent":
        return source.content ?? null;
      case "groupContent":
        return source.objectives ?? null;
      case "pointAdminCommentContent":
        return data?.admin_comment?.text || "No translation";
      case "postTags":
        return data?.tags || "No translation";
      case "customRatingName": {
        const group = source.Group
          ?.configuration as Partial<YpGroupConfiguration> | null;
        return (
          group?.customRatings?.[Number(source.custom_rating_index)]?.name ??
          "No translation"
        );
      }
      case "aoiWelcomeMessage":
        return (
          config?.allOurIdeas?.earl?.configuration?.welcome_message ?? null
        );
      case "aoiWelcomeHtml":
        return config?.allOurIdeas?.earl?.configuration?.welcome_html ?? null;
      case "domainWelcomeHtml":
        return (
          config?.welcomeHtmlInsteadOfCommunitiesList?.replace(
            "<AOI_SITE_STATS>",
            "",
          ) ?? null
        );
      case "postTranscriptContent":
        return data?.transcript?.text ?? null;
      default:
        if (
          typeof type === "string" &&
          groupTextFields.has(type) &&
          typeof config?.[type] === "string"
        )
          return config[type];
        return null;
    }
  } catch (error) {
    log.error("Failed to get content to translate", { error });
    return null;
  }
}

export function fixUpLanguage(language: string) {
  const locale = language.replace("_", "-");
  if (locale === "sr-latin") return "sr-Latn";
  if (locale === "zh-CN" || locale === "zh-TW") return locale;
  return locale.split("-")[0];
}
