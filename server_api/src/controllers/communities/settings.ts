import type { YpRequest } from "../../httpTypes.js";
import type { Community } from "../../models/instances.js";
import {
  collectionSettings,
  jsonSetting,
} from "../shared/collectionSettings.js";
export function updateCommunityConfigParameters(
  req: YpRequest,
  community: Community,
) {
  const body = req.body;
  const config = collectionSettings(
    community.configuration,
    body,
    toggles,
    text,
    true,
  );
  for (const field of [
    "disableCollectionUpLink",
    "disableDomainUpLink",
    "disableNameAutoTranslation",
  ])
    config[field] = !!body[field] && body[field] != "";
  config.registrationQuestionsJson = jsonSetting(
    config.registrationQuestions,
    "registrationQuestions",
  );
  community.configuration = config;
  community.google_analytics_code =
    body.google_analytics_code && body.google_analytics_code != ""
      ? body.google_analytics_code
      : null;
  community.only_admins_can_create_groups = !!body.onlyAdminsCanCreateGroups;
  if (body.defaultLocale && body.defaultLocale != "")
    community.default_locale = body.defaultLocale;
  community.theme_id = body.themeId ? parseInt(body.themeId) : null;
  if (body.status && body.status != "") community.status = body.status;
}
const toggles = [
  "forceSecureSamlLogin",
  "hideRecommendationOnNewsFeed",
  "useAsTemplate",
  "closeNewsfeedSubmissions",
  "useCommunityIdForAnalytics",
  "disableGroupDynamicFontSizes",
  "hideGroupListCardObjectives",
  "alwaysHideLogoImage",
  "hideItemCount",
  "hideGroupTypeInList",
  "recalculateCountersRecursively",
  "useVideoCover",
  "hideAllTabs",
  "alwaysShowOnDomainPage",
  "useReadMoreForDescription",
  "hideLogoBoxExceptOnMobile",
  "hideInfoBoxExceptForAdmins",
  "hideLogoBoxShadow",
  "muteNotificationsForEndorsements",
  "useTextOnlyInfoBox",
  "useInfoIconInsteadOfHelpIcon",
  "sortBySortOrder",
  "sortAlphabetically",
  "orderByRandom",
  "enableFraudDetection",
  "useZiggeo",
];
const text = [
  "alternativeHeader",
  "defaultLocationLongLat",
  "facebookPixelId",
  "redirectToGroupId",
  "customBackURL",
  "customBackName",
  "welcomeHTML",
  "externalId",
  "communityId",
  "customSamlDeniedMessage",
  "customSamlLoginMessage",
  "appHomeScreenShortName",
  "signupTermsPageId",
  "welcomePageId",
  "themeOverrideColorPrimary",
  "themeOverrideColorAccent",
  "themeOverrideBackgroundColor",
  "highlightedLanguages",
  "actAsLinkToExternalYPSite",
  "registrationQuestions",
];
