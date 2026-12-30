import type { Group } from "../../models/instances.js";
import log from "../../utils/loggerTs.js";
import { type YpRequest } from "../../httpTypes.js";
import { positiveDbId } from "../../utils/is_valid_db_id.js";

export function truthValueFromBody(value: unknown) {
  return !!value && value != "";
}

export const moveGroupTo = (
  req: YpRequest,
  group: Pick<Group, "in_group_folder_id">,
) => {
  const value: unknown = req.body.moveGroupTo;
  const id = typeof value === "string" ? value.split(" - ")[0] : value;
  if (typeof id === "string" && id.includes("C")) {
    group.in_group_folder_id = null;
  } else if (id !== "0" && id !== 0) {
    const target = positiveDbId(id);
    if (!target) return false;
    group.in_group_folder_id = target;
  }
  return true;
};

export function updateGroupConfigParameters(
  req: YpRequest,
  group: Pick<Group, "configuration" | "status" | "theme_id">,
) {
  const body: Record<string, unknown> = req.body;
  const config: Record<string, unknown> = { ...group.configuration };
  for (const key of toggles) config[key] = truthValueFromBody(body[key]);
  for (const key of optionalText)
    config[key] = truthValueFromBody(body[key]) ? body[key] : null;
  for (const [key, fallback] of Object.entries(defaults)) {
    config[key] = truthValueFromBody(body[key]) ? body[key] : fallback;
    if (key.endsWith("UploadLimitSec") && parseInt(String(config[key])) > 600)
      config[key] = 600;
  }

  if (typeof body.status === "string" && body.status)
    group.status = body.status;
  if (truthValueFromBody(body.defaultLocale))
    config.defaultLocale = body.defaultLocale;
  if (truthValueFromBody(body.uploadedDefaultDataImageId))
    config.defaultDataImageId = body.uploadedDefaultDataImageId;
  if (truthValueFromBody(body.uploadedDefaultPostImageId))
    config.uploadedDefaultPostImageId = body.uploadedDefaultPostImageId;
  config.itemViewMode =
    body.itemViewMode === "list" || body.itemViewMode === "grid"
      ? body.itemViewMode
      : null;

  config.structuredQuestionsJson = parseQuestions(body.structuredQuestions);
  config.registrationQuestionsJson = parseField(
    "registrationQuestions",
    body.registrationQuestions,
  );
  config.dataForVisualizationJson = parseField(
    "dataForVisualization",
    body.dataForVisualization,
  );
  for (const key of ["ltp", "allOurIdeas", "theme", "staticHtml"])
    config[key] = parseField(key, body[key]);

  const ratingsText =
    typeof body.customRatingsText === "string" && body.customRatingsText
      ? body.customRatingsText
      : null;
  config.customRatingsText = ratingsText;
  if (ratingsText) {
    const parts = ratingsText.split(",");
    if (parts.length > 2) {
      const ratings = [];
      for (let i = 0; i < parts.length; i += 3)
        ratings.push({
          name: parts[i],
          numberOf: parts[i + 1],
          emoji: parts[i + 2],
        });
      config.customRatings = ratings;
    } else log.error("Ratings not in correct format for customRatings");
  } else config.customRatings = null;
  if (truthValueFromBody(body.inheritThemeFromCommunity)) group.theme_id = null;
  if (
    truthValueFromBody(body.forAgentId) &&
    truthValueFromBody(body.inputOutput)
  ) {
    config.agents = {
      inputConnectorForAgentId:
        body.inputOutput === "input" ? body.forAgentId : undefined,
      outputConnectorForAgentId:
        body.inputOutput === "output" ? body.forAgentId : undefined,
    };
  }
  group.configuration = config;
}

function parseField(key: string, value: unknown): unknown {
  if (typeof value === "string" && value) {
    try {
      return JSON.parse(value.trim().replace(/[\n\r]/g, ""));
    } catch (error) {
      log.error("Could not parse group settings", { key, error });
    }
  }
  return key === "staticHtml" ? undefined : null;
}
const numberedTypes = new Set([
  "textfield",
  "textfieldlong",
  "textarea",
  "textarealong",
  "numberfield",
  "checkboxes",
  "radios",
  "dropdown",
]);
function parseQuestions(value: unknown) {
  const questions = parseField("structuredQuestions", value);
  if (!Array.isArray(questions)) return null;
  let index = 0;
  for (const question of questions) {
    if (typeof question?.type !== "string") return null;
    if (numberedTypes.has(question.type.toLowerCase()))
      question.questionIndex = ++index;
  }
  return questions;
}
// Unchecked checkboxes are absent from a submitted group form.
const toggles = [
  "canVote",
  "canAddNewPosts",
  "disableDebate",
  "hideDebate",
  "locationHidden",
  "showWhoPostedPosts",
  "allowAnonymousUsers",
  "allowAnonymousAutoLogin",
  "anonymousAskRegistrationQuestions",
  "hideAllTabs",
  "hideNewPostOnPostPage",
  "newPointOptional",
  "hideHelpIcon",
  "useInfoIconInsteadOfHelpIcon",
  "hideEmoji",
  "hideGroupHeader",
  "hidePointAuthor",
  "hidePostAuthor",
  "hideDownVoteForPost",
  "attachmentsEnabled",
  "moreContactInformation",
  "moreContactInformationAddress",
  "useContainImageMode",
  "disableFacebookLoginForGroup",
  "disableNameAutoTranslation",
  "hideNewPost",
  "disableCollectionUpLink",
  "disableCommunityUpLink",
  "makeCategoryRequiredOnNewPost",
  "showVideoUploadDisclaimer",
  "hideVoteCount",
  "hideGroupType",
  "hideVoteCountUntilVoteCompleted",
  "hidePostCover",
  "hidePostDescription",
  "hideDebateIcon",
  "hideSharing",
  "hidePointAgainst",
  "disablePostPageLink",
  "hidePostActionsInGrid",
  "forceSecureSamlLogin",
  "forceSecureSamlEmployeeLogin",
  "galleryMode",
  "showNameUnderLogoImage",
  "alwaysHideLogoImage",
  "hideStatsAndMembership",
  "hideItemCount",
  "centerGroupName",
  "noGroupCardShadow",
  "hideNewestFromFilter",
  "hideGroupLevelTabs",
  "hidePostFilterAndSearch",
  "categoryListView",
  "hidePostImageUploads",
  "hideNewPointOnNewIdea",
  "usePostListFormatOnDesktop",
  "usePostTagsForPostListItems",
  "usePostTagsForPostCards",
  "usePostTags",
  "closeNewsfeedSubmissions",
  "hideNewsfeeds",
  "allowGenerativeImages",
  "askUserIfNameShouldBeDisplayed",
  "allowPostVideoUploads",
  "allowPointVideoUploads",
  "useVideoCover",
  "hideRecommendationOnNewsFeed",
  "useAsTemplate",
  "disableMachineTranscripts",
  "hideLogoBoxExceptOnMobile",
  "hideInfoBoxExceptForAdmins",
  "hideLogoBoxShadow",
  "descriptionSimpleFormat",
  "hidePointForAgainstIcons",
  "transcriptSimpleFormat",
  "allowPostAudioUploads",
  "allowPointAudioUploads",
  "useAudioCover",
  "isDataVisualizationGroup",
  "allowAdminsToDebate",
  "allowAdminAnswersToPoints",
  "allPostsBlockedByDefault",
  "useCommunityTopBanner",
  "makeMapViewDefault",
  "allowOneTimeLoginWithName",
  "simpleFormatDescription",
  "resourceLibraryLinkMode",
  "collapsableTranscripts",
  "hideMediaInput",
  "hideQuestionIndexOnNewPost",
  "allowWhatsAppSharing",
  "inheritThemeFromCommunity",
  "exportSubCodesForRadiosAndCheckboxes",
  "forceShowDebateCountOnPost",
];
const optionalText = [
  "alternativeHeader",
  "defaultLocationLongLat",
  "alternativeTextForNewIdeaButton",
  "alternativeTextForNewIdeaButtonClosed",
  "alternativeTextForNewIdeaButtonHeader",
  "alternativeTextForNewIdeaSaveButton",
  "customCategoryQuestionText",
  "alternativePointForHeader",
  "alternativePointAgainstHeader",
  "alternativePointForLabel",
  "alternativePointAgainstLabel",
  "externalGoalTriggerUrl",
  "welcomePageId",
  "maxDaysBackForRecommendations",
  "groupType",
  "externalId",
  "customTitleQuestionText",
  "customFilterText",
  "customBackURL",
  "customBackName",
  "customVoteUpHoverText",
  "customVoteDownHoverText",
  "descriptionTruncateAmount",
  "maxNumberOfGroupVotes",
  "urlToReviewActionText",
  "structuredQuestions",
  "registrationQuestions",
  "dataForVisualization",
  "themeOverrideColorPrimary",
  "themeOverrideColorAccent",
  "customUserNamePrompt",
  "customTermsIntroText",
  "customTabTitleNewLocation",
  "forcePostSortMethodAs",
  "pointCharLimit",
  "customThankYouTextNewPosts",
  "customAdminCommentsTitle",
  "themeOverrideBackgroundColor",
  "hideNameInputAndReplaceWith",
  "actAsLinkToCommunityId",
  "optionalSortOrder",
];
const defaults = {
  endorsementButtons: "hearts",
  postDescriptionLimit: "500",
  videoPostUploadLimitSec: "60",
  audioPostUploadLimitSec: "60",
  videoPointUploadLimitSec: "30",
  audioPointUploadLimitSec: "30",
};
