import type { YpRequest } from "../../httpTypes.js";
import type { Domain } from "../../models/instances.js";
import { collectionSettings } from "../shared/collectionSettings.js";

export function updateDomainProperties(domain: Domain, req: YpRequest) {
  const body = req.body;
  domain.ensureApiKeySetup();
  const keys = { ...domain.secret_api_keys };
  for (const provider of ["facebook", "google", "twitter", "github"] as const)
    keys[provider] = {
      ...keys[provider],
      client_id: body[provider + "ClientId"],
      client_secret: body[provider + "ClientSecret"],
    };
  if (body.samlEntryPoint)
    keys.saml = {
      ...keys.saml,
      entryPoint: body.samlEntryPoint,
      callbackUrl: body.samlCallbackUrl,
      cert: body.samlCert,
      issuer: body.samlIssuer,
      identifierFormat: body.samlIdentifierFormat,
    };
  domain.secret_api_keys = keys;
  const config = collectionSettings(
    domain.configuration,
    body,
    toggles,
    text,
    false,
  );
  config.customerAiTokenMarkupPercent = body.customerAiTokenMarkupPercent
    ? parseInt(body.customerAiTokenMarkupPercent)
    : null;
  domain.configuration = config;
  domain.name = body.name;
  domain.description = body.description;
  domain.google_analytics_code = body.google_analytics_code || null;
  domain.only_admins_can_create_communities =
    body.onlyAdminsCanCreateCommunities &&
    body.onlyAdminsCanCreateCommunities !== "";
  domain.theme_id = body.themeId ? parseInt(body.themeId) : null;
  if (body.defaultLocale) domain.default_locale = body.defaultLocale;
}
const toggles = [
  "hideAppBarIfWelcomeHtml",
  "useLoginOnDomainIfNotLoggedIn",
  "forceElectronicIds",
  "doNotCreateElectronicIdUsersAutomatically",
  "forceSecureSamlEmployeeLogin",
  "disableNameAutoTranslation",
  "useVideoCover",
  "hideDomainNews",
  "hideDomainTabs",
  "hideAllTabs",
  "hideItemCount",
  "sortAlphabetically",
  "useFixedTopAppBar",
  "disableArrowBasedTopNavigation",
  "onlyAllowCreateUserOnInvite",
];
const text = [
  "welcomeHtmlInsteadOfCommunitiesList",
  "customSamlLoginText",
  "samlLoginButtonUrl",
  "customSAMLErrorHTML",
  "preloadCssUrl",
  "plausibleDataDomains",
  "ziggeoApplicationToken",
  "ga4Tag",
  "customUserRegistrationText",
  "appHomeScreenShortName",
];
