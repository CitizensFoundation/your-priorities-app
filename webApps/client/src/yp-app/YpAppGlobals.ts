import i18next from "i18next";
//TODO: Fix moment
//import moment from 'moment';
import HttpApi from "i18next-http-backend";

declare let __LOCALES_DIR__: string;

import { YpServerApi } from "../common/YpServerApi.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";
import { YpCodeBase } from "../common/YpCodeBaseclass.js";
import { YpRecommendations } from "./YpRecommendations.js";
import { YpCache } from "./YpCache.js";
import { YpOffline } from "./YpOffline.js";
import { privateAnalyticsPage, YpAnalytics } from "./YpAnalytics.js";
import { YpThemeManager } from "./YpThemeManager.js";
import { YpSnackbar } from "./yp-snackbar.js";

export class YpAppGlobals extends YpCodeBase {
  seenWelcome = false;

  resetSeenWelcome = false;

  disableWelcome = false;

  skipRedirect = false;

  activityHost = "";

  domain: YpDomainData | undefined;

  groupConfigOverrides: Record<number, Record<string, string | boolean>> = {};

  currentAnonymousUser: YpUserData | undefined;

  currentGroup: YpGroupData | undefined;

  registrationQuestionsGroup: YpGroupData | undefined;

  currentAnonymousGroup: YpGroupData | undefined;

  currentForceSaml = false;

  disableFacebookLoginForGroup = false;

  googleMapsApiKey: string | undefined;

  hasLlm = false;

  currentSamlDeniedMessage: string | undefined;

  currentSamlLoginMessage: string | undefined;

  originalQueryParameters: Record<string, string | number | undefined> = {};

  externalGoalTriggerGroupId: number | undefined;

  externalGoalCounter = 0;

  appStartTime!: Date;

  autoTranslate = false;

  goalTriggerEvents: Array<string> = [
    "newPost",
    "endorse_up",
    "endorse_down",
    "newPointFor",
    "newPointAgainst",
  ];

  haveLoadedLanguages = false;

  hasTranscriptSupport = false;

  currentClientMemoryUuid: string | undefined;

  hasVideoUpload = false;

  hasAudioUpload = false;

  myDomains: Array<YpShortDomainList> | undefined;

  // Locale seleted from query or loaded
  locale: string | undefined;

  // TODO: Remove any,
  i18nTranslation: any | undefined;

  serverApi!: YpServerApi;

  recommendations!: YpRecommendations;

  cache!: YpCache;

  offline!: YpOffline;

  analytics!: YpAnalytics;

  theme!: YpThemeManager;

  highlightedLanguages: string | undefined;

  magicTextIronResizeDebouncer: number | undefined;

  signupTermsPageId: number | undefined;

  retryMethodAfter401Login: Function | undefined;

  groupLoadNewPost = false;

  groupNeedsRefresh = false;

  communityNeedsRefresh = false;

  domainNeedsRefresh = false;

  defaultTheme = {
    variant: "monochrome" as MaterialDynamicVariants,
    neutralColor: "ffffff",
    primaryColor: "ffdc2f",
    tertiaryColor: "1e90ff",
    oneColorScheme: "tonal" as MaterialColorScheme,
    secondaryColor: "121212",
    neutralVariantColor: "ffffff",
    useLowestContainerSurface: true,
  };

  constructor(serverApi: YpServerApi, disableInit = false) {
    super();

    if (!disableInit) {
      this.appStartTime = new Date();

      this.serverApi = serverApi;
      this.recommendations = new YpRecommendations(serverApi);
      this.cache = new YpCache();
      this.analytics = new YpAnalytics();
      this.theme = new YpThemeManager();
      if (this.defaultTheme) {
        this.theme.setTheme(undefined, { theme: this.defaultTheme });
      }

      this.offline = new YpOffline();

      // Boot
      this.boot();
      this.hasVideoUploadSupport();
      this.hasAudioUploadSupport();

      //TODO: See if this is recieved
      this.fireGlobal("app-ready");
      this.parseQueryString();
      this.addGlobalListener("yp-logged-in", this._userLoggedIn.bind(this));
    }
  }

  async setupMyDomains() {
    if (this.domain && window.appUser && window.appUser.user) {
      this.myDomains = await this.serverApi.getMyDomains();
      this.fireGlobal("yp-my-domains-loaded", { domains: this.myDomains });
    } else {
      console.log("No domain or user found while setting up my domains");
    }
  }

  showRecommendationInfoIfNeeded() {
    if (!localStorage.getItem("ypHaveShownRecommendationInfo")) {
      localStorage.setItem("ypHaveShownRecommendationInfo", "1");
      this.fireGlobal("yp-notify-dialog", {
        text: this.t("recommendationToastInfo"),
      });
    }
  }

  showSpeechToTextInfoIfNeeded() {
    if (
      window.appGlobals.hasTranscriptSupport &&
      !localStorage.getItem("haveShownTranscriptInfo")
    ) {
      localStorage.setItem("haveShownTranscriptInfo", "1");
      this.fireGlobal("yp-notify-dialog", { text: this.t("speechToTextInfo") });
    }
  }

  async hasVideoUploadSupport() {
    const response =
      (await this.serverApi.hasVideoUploadSupport()) as YpHasVideoResponse | void;
    if (response) {
      window.appGlobals.hasVideoUpload = response.hasVideoUploadSupport;
      window.appGlobals.hasTranscriptSupport = response.hasTranscriptSupport;
      this.fireGlobal("yp-has-video-upload");
    }
  }

  sendVideoView(videoId: number | string) {
    this.serverApi.sendVideoView({ videoId: videoId });
    this.activity("view", "video", videoId);
  }

  sendLongVideoView(videoId: number | string) {
    this.serverApi.sendVideoView({ videoId: videoId, longPlaytime: true });
    this.activity("view", "videoLong", videoId);
  }

  async hasAudioUploadSupport() {
    const response =
      (await this.serverApi.hasAudioUploadSupport()) as YpHasAudioResponse | void;
    if (response) {
      window.appGlobals.hasAudioUpload = response.hasAudioUploadSupport;
      this.fireGlobal("yp-has-audio-upload");
    }
  }

  sendAudioListen(audioId: number | string) {
    this.serverApi.sendAudioView({ audioId: audioId });
    this.activity("view", "audio", audioId);
  }

  sendLongAudioListen(audioId: number | string) {
    this.serverApi.sendAudioView({ audioId: audioId, longPlaytime: true });
    this.activity("view", "audioLong", audioId);
  }

  private normalizeLocale(locale: unknown): string | undefined {
    // Locale values become URL path segments. Keep the underscore form used by
    // the bundled translations, but reject URL syntax before storing or loading it.
    if (
      typeof locale !== "string" ||
      locale.length > 128 ||
      locale !== locale.trim() ||
      !/^[a-z]{2,8}(?:[-_][a-z0-9]{1,8})*$/i.test(locale)
    ) {
      return undefined;
    }
    return locale.replace(/-/g, "_").toLowerCase();
  }

  changeLocaleIfNeededAfterWait(locale: string, force: boolean) {
    const normalizedLocale = this.normalizeLocale(locale);
    if (
      window.appGlobals.haveLoadedLanguages === true &&
      normalizedLocale &&
      this.language != normalizedLocale
    ) {
      if (force || !this.normalizeLocale(localStorage.getItem("yp-user-locale"))) {
        i18next.changeLanguage(normalizedLocale, () => {
          //TODO: Fix moment
          //moment.locale([locale, 'en']);
          this.language = normalizedLocale;
          this.locale = normalizedLocale;
          this.updateDocumentLanguage(normalizedLocale);
          this.fireGlobal("yp-language-loaded", { language: normalizedLocale });
          this.fireGlobal("language-loaded", { language: normalizedLocale });
        });
      }
    }
  }

  updateDocumentLanguage(locale: string) {
    const documentLanguage = locale.replace(/_/g, "-").toLowerCase();
    const languagePrefix = documentLanguage.substring(0, 2);
    const rtlLanguages = [
      "fa",
      "ar",
      "he",
      "ur",
      "ps",
      "ku",
      "sd",
      "dv",
      "ug",
      "yi",
    ];

    document.documentElement.lang = documentLanguage || "en";
    document.documentElement.dir = rtlLanguages.includes(languagePrefix)
      ? "rtl"
      : "ltr";
  }

  setHighlightedLanguages(languages: string | undefined) {
    this.highlightedLanguages = languages;
    this.fireGlobal("yp-refresh-language-selection");
  }

  changeLocaleIfNeeded(locale: string, force = false) {
    if (!this.normalizeLocale(locale)) return;
    if (window.appGlobals.haveLoadedLanguages) {
      this.changeLocaleIfNeededAfterWait(locale, force);
    } else {
      setTimeout(() => {
        console.warn(
          "Locales not loaded while trying to load languages, trying again in 100 ms"
        );
        this.changeLocaleIfNeeded(locale, force);
      }, 100);
    }
  }

  //TODO: Test this well
  parseQueryString() {
    const queryString = (window.location.search || "?").substr(1);

    const params: Record<string, string> = {};

    const queries = queryString.split("&");

    queries.forEach((indexQuery: string) => {
      const indexPair = indexQuery.split("=");

      const queryKey = decodeURIComponent(indexPair[0]);
      const queryValue = decodeURIComponent(
        indexPair.length > 1 ? indexPair[1] : ""
      );

      params[queryKey] = queryValue;
    });

    this.originalQueryParameters = params;
  }

  setAnonymousUser(user: YpUserData | undefined) {
    this.currentAnonymousUser = user;
  }

  setRegistrationQuestionGroup(group: YpGroupData | undefined) {
    if (
      group &&
      group.configuration &&
      group.configuration.registrationQuestionsJson
    ) {
      this.registrationQuestionsGroup = group;
      window.appUser.checkRegistrationAnswersCurrent();
    } else {
      this.registrationQuestionsGroup = undefined;
    }
  }

  setAnonymousGroupStatus(group: YpGroupData | undefined) {
    if (
      group &&
      group.configuration &&
      (group.configuration.allowAnonymousUsers ||
        group.configuration.allowOneTimeLoginWithName)
    ) {
      this.currentAnonymousGroup = group;
      if (!window.appUser.user && this.currentAnonymousUser) {
        window.appUser.setLoggedInUser(this.currentAnonymousUser);
      } else if (
        window.appUser &&
        !window.appUser.user &&
        group.configuration.allowAnonymousAutoLogin &&
        this.originalQueryParameters &&
        this.originalQueryParameters.autoLogin
      ) {
        window.appUser.autoAnonymousLogin();
      }
    } else {
      if (
        window.appUser &&
        window.appUser.user &&
        window.appUser.user.profile_data &&
        window.appUser.user.profile_data.isAnonymousUser
      ) {
        window.appUser.removeAnonymousUser();
      }
      this.currentAnonymousGroup = undefined;
    }
  }

  _domainChanged(domain: YpDomainData | undefined) {
    if (domain) {
      this.fireGlobal("yp-domain-changed", { domain: domain });
    }
  }

  notifyUserViaToast(text: string) {
    this.fireGlobal("yp-open-toast", { text: text });
  }

  reBoot() {
    this.boot();
  }

  async _userLoggedIn(event: CustomEvent) {
    const user: YpUserData = event.detail;
    if (user) {
      //TODO: Look at this
      setTimeout(() => {
        /*if (typeof ga == 'function') {
          ga('set', '&uid', user.id);
        }*/
      }, 250); // Wait a bit to make sure google analytics tracking id has been set up dynamically
      await this.setupMyDomains();
    }
    this.recommendations.reset();
  }

  setupTranslationSystem(loadPathPrefix: string = "") {
    const hostname = window.location.hostname;
    let defaultLocale = "en";
    if (hostname.indexOf("betrireykjavik") > -1) {
      defaultLocale = "is";
    } else if (hostname.indexOf("betraisland") > -1) {
      defaultLocale = "is";
    } else if (hostname.indexOf("forbrukerradet") > -1) {
      defaultLocale = "no";
    } else {
      const tld = hostname.substring(hostname.lastIndexOf("."));
      const localeByTld: Record<string, string> = {
        ".fr": "fr",
        ".hr": "hr",
        ".hu": "hu",
        ".nl": "nl",
        ".no": "no",
        ".pl": "pl",
        ".tw": "zh_tw",
      };
      defaultLocale = localeByTld[tld] || "en";
    }

    const storedLocale = this.normalizeLocale(localStorage.getItem("yp-user-locale"));
    if (storedLocale) {
      defaultLocale = storedLocale;
    }

    const localeFromUrl = this.normalizeLocale(
      window.appGlobals.originalQueryParameters?.["locale"]
    );

    if (
      window.appGlobals.originalQueryParameters &&
      window.appGlobals.originalQueryParameters["startAutoTranslate"]
    ) {
      setTimeout(() => {
        this.startTranslation();
      }, 2500);
    }

    if (localeFromUrl) {
      defaultLocale = localeFromUrl;
      localStorage.setItem("yp-user-locale", localeFromUrl);
    }

    const localesFolder =
      typeof __LOCALES_DIR__ !== "undefined" ? __LOCALES_DIR__ : "locales";

    i18next.use(HttpApi).init(
      {
        lng: defaultLocale,
        fallbackLng: "en",
        backend: {
          loadPath: `${loadPathPrefix}/${localesFolder}/{{lng}}/{{ns}}.json`,
        },
      },
      () => {
        window.appGlobals.locale = defaultLocale;
        window.appGlobals.i18nTranslation = i18next;
        window.appGlobals.haveLoadedLanguages = true;
        this.language = defaultLocale;
        this.updateDocumentLanguage(defaultLocale);
        //TODO: Fix moment
        //moment.locale([defaultLocale, 'en']);
        // wait for 2 seconds
        this.fireGlobal("yp-language-loaded", { language: defaultLocale });
        this.fireGlobal("language-loaded", { language: defaultLocale });
      }
    );
  }

  startTranslation() {
    window.appGlobals.autoTranslate = true;
    this.fireGlobal("yp-auto-translate", true);
    window.appDialogs.getDialogAsync("masterToast", (toast: YpSnackbar) => {
      toast.labelText = this.t("autoTranslationStarted");
      toast.open = true;
    });
  }

  stopTranslation() {
    window.appGlobals.autoTranslate = false;
    this.fireGlobal("yp-auto-translate", false);
    window.appDialogs.getDialogAsync("masterToast", (toast: YpSnackbar) => {
      toast.labelText = this.t("autoTranslationStopped");
      toast.open = true;
    });
    sessionStorage.setItem("dontPromptForAutoTranslation", "1");
  }

  setCurrentDomain(domain: YpDomainData) {
    // Cached groups can contain only a domain's id, name and theme_id.
    // Keep the loaded fields for that same domain, especially configuration,
    // without leaking settings when navigating to a different domain.
    const currentDomain = this.domain?.id === domain.id ? this.domain : undefined;
    this.domain = {
      ...currentDomain,
      ...domain,
      configuration: domain.configuration ?? currentDomain?.configuration ?? {},
    };
    this.fireGlobal("yp-domain-changed", { domain: this.domain });
  }

  async boot() {
    const results = (await this.serverApi.boot()) as YpDomainGetResponse | void;
    if (results) {
      this.domain = results.domain;
      this.googleMapsApiKey = results.domain.googleMapsApiKey;
      this.hasLlm =
        results.domain.hasLlm !== undefined ? results.domain.hasLlm : false;
      this._domainChanged(this.domain);
      this.setupMyDomains();

      if (!this.skipRedirect) {
        if (window.location.pathname == "/") {
          if (
            results.community &&
            results.community.configuration &&
            results.community.configuration.redirectToGroupId
          ) {
            YpNavHelpers.redirectTo(
              "/group/" + results.community.configuration.redirectToGroupId
            );
          } else if (
            results.community &&
            !results.community.is_community_folder
          ) {
            YpNavHelpers.redirectTo("/community/" + results.community.id);
          } else if (
            results.community &&
            results.community.is_community_folder
          ) {
            YpNavHelpers.redirectTo(
              "/community_folder/" + results.community.id
            );
          } else {
            YpNavHelpers.redirectTo("/domain/" + this.domain.id);
            this.fireGlobal("yp-change-header", {
              headerTitle: this.domain.domain_name,
              headerDescription: this.domain.description,
            });
          }
        }
      }
    }
    this.fireGlobal("yp-boot-from-server");
  }

  setupGroupConfigOverride(groupId: number, configOverride: string) {
    const configOverrideHash: Record<string, string> = {};
    configOverride.split(";").forEach(function (configItem) {
      const splitItem = configItem.split("=");
      configOverrideHash[splitItem[0]] = splitItem[1];
    });
    this.groupConfigOverrides[groupId] = configOverrideHash;
    if (configOverrideHash["ln"]) {
      this.changeLocaleIfNeeded(configOverrideHash["ln"], true);
    }
  }

  // Example use http://localhost:4242/group/47/config/hg=1;rn=Your Priorities;ru=https://yrpri.org/
  overrideGroupConfigIfNeeded(
    groupId: number,
    configuration: YpGroupConfiguration
  ) {
    if (!configuration) {
      configuration = {};
    }
    const override = this.groupConfigOverrides[groupId];
    if (!override) {
      return configuration;
    } else {
      if (override["hg"]) {
        configuration["hideGroupHeader"] = Boolean(override["hg"]);
      }
      if (override["ht"]) {
        configuration["hideAllTabs"] = Boolean(override["ht"]);
      }
      if (override["hh"]) {
        configuration["hideHelpIcon"] = Boolean(override["hh"]);
      }
      if (override["ih"]) {
        configuration["useInfoIconInsteadOfHelpIcon"] = Boolean(override["ih"]);
      }
      if (override["rn"]) {
        configuration["customBackName"] = override["rn"] as string;
      }
      if (override["ru"]) {
        configuration["customBackURL"] = override["ru"] as string;
      }
      return configuration;
    }
  }

  postLoadGroupProcessing(group: YpGroupData) {
    if (this.originalQueryParameters["yu"]) {
      this.serverApi.marketingTrackingOpen(
        group.id,
        this.originalQueryParameters
      );
      this.externalGoalTriggerGroupId = group.id;
      this.goalTriggerEvents = ["newPost", "newPointFor", "newPointAgainst"];
      this.originalQueryParameters["goalThreshold"] = 1;
    }
  }

  checkExternalGoalTrigger(type: string) {
    if (
      this.externalGoalTriggerGroupId &&
      this.originalQueryParameters &&
      this.originalQueryParameters.goalThreshold &&
      this.goalTriggerEvents.indexOf(type) > -1
    ) {
      this.externalGoalCounter += 1;
      if (
        this.externalGoalCounter == this.originalQueryParameters.goalThreshold
      ) {
        this.serverApi.triggerTrackingGoal(
          this.externalGoalTriggerGroupId,
          this.originalQueryParameters
        );
      }
    }
  }

  activity(
    type: string,
    object: object | string | undefined = undefined,
    context: string | object | number | undefined = undefined,
    target: string | object | undefined = undefined
  ) {
    if (privateAnalyticsPage()) return;
    let actor;

    if (window.appUser && window.appUser.user) {
      actor = window.appUser.user.id;
    } else {
      actor = "-1";
    }

    let logString = "activity stream: " + actor + " " + type + " " + object;

    console.log(logString);

    if (context) logString += " " + context;

    if (type == "open") {
      // Wait by sending open so pageview event can be completed before
      setTimeout(() => {
        this.analytics.sendToAnalyticsTrackers(
          "send",
          "event",
          object || {},
          type
        );
      }, 25);
    } else {
      this.analytics.sendToAnalyticsTrackers(
        "send",
        "event",
        object || {},
        type
      );
    }

    this.serverApi.createActivityFromApp({
      actor: actor,
      type: type,
      object: object,
      target: JSON.stringify(target),
      context: context ? context : "",
      path_name: location.pathname,
      referrer: document.referrer,
      screen_width: window.innerWidth,
      url: window.location.href,
      userLocale: this.locale,
      userAutoTranslate: this.autoTranslate,
      groupId: this.currentGroup ? this.currentGroup.id : undefined,
      event_time: new Date().toISOString(),
      session_id: this.getSessionFromCookie(),
      user_agent: navigator.userAgent,
    });

    if (type === "completed" || type === "clicked") {
      this.checkExternalGoalTrigger(object as string);
    }
  }

  setSeenWelcome() {
    this.seenWelcome = true;
    localStorage.setItem("yrpri-welcome-status", "1");
  }

  getSessionFromCookie() {
    const strCookies = document.cookie;
    const cookiearray = strCookies.split(";");
    let sid = "";
    for (let i = 0; i < cookiearray.length; i++) {
      const name = cookiearray[i].split("=")[0];
      const value = cookiearray[i].split("=")[1];
      if (name == " connect.sid") sid = value;
    }
    return sid;
  }
}
