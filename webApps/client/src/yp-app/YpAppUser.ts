import { countPositiveVotes, groupVoteLimit } from "../yp-post/endorsement.js";
import { YpServerApi } from "../common/YpServerApi.js";
import { YpCodeBase } from "../common/YpCodeBaseclass.js";
import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { YpLogin } from "../yp-user/yp-login.js";
import type { YpRegistrationQuestionsDialog } from "../yp-user/yp-registration-questions-dialog.js";
import type { YpMissingEmail } from "../yp-user/yp-missing-email.js";

import FingerprintJS from "@fingerprintjs/fingerprintjs";
import { YpSnackbar } from "./yp-snackbar.js";
import { YpPostRatingsInfo } from "../yp-rating/yp-post-ratings-info.js";
import { YpPointActions } from "../yp-point/yp-point-actions.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";

function isSessionUser(user: YpUserData | void): user is YpUserData {
  return !!user && typeof user === "object" && !user.notLoggedIn &&
    Number.isSafeInteger(user.id) && user.id > 0 && typeof user.name === "string" && !!user.name.trim() &&
    !("error" in user && user.error) && !("isError" in user && user.isError);
}

export class YpAppUser extends YpCodeBase {
  serverApi: YpServerApi;

  loginForAcceptInviteParams: {
    token: string;
    editDialog: HTMLElement;
  } | null = null;

  loginForEditParams: {
    editDialog: HTMLElement;
    newOrUpdate: boolean;
    params: object;
    refreshFunction: Function;
  } | null = null;

  loginForNewPointParams: {
    postPointsElement: HTMLElement;
    params: { value: number; content: string };
  } | null = null;

  loginForEndorseParams: {
    postId: number;
    groupId: number;
    route: string;
    value: number;
    owner?: YpUserData;
    fingerprint?: Record<string, unknown>;
  } | null = null;
  private endorsementNavigation?: AbortController;

  loginForRatingsParams: {
    postActionElement: YpPostRatingsInfo;
    postId: number;
    route: string;
  } | null = null;

  loginForPointQualityParams: {
    pointActionElement: HTMLElement;
    params: { value: number };
  } | null = null;

  loginForMembershipParams: {
    membershipActionElement: HTMLElement;
    params: { value: string; content: string };
  } | null = null;

  loginFor401refreshFunction: Function | undefined;

  loginForNotificationSettingsParams = false;

  loginForNewPostGroupId: number | null = null;

  toastLoginTextCombined: string | undefined;

  toastLogoutTextCombined: string | undefined;

  user: YpUserData | null | undefined;

  endorsementPostsIndex: Record<number, YpEndorsement> = {};
  private endorsementChecks?: Set<Set<number>>;

  groupCurrentVoteCountIndex: Record<number, number> = {};

  ratingPostsIndex: Record<number, Record<number, YpRatingData>> = {};

  membershipsIndex: Record<string, Record<number, boolean>> = {};

  pointQualitiesIndex: Record<number, YpPointQuality> = {};

  adminRights: YpAdminRights | undefined;

  promoterRights: YpPromoterRights | undefined;

  memberships: YpMemberships | undefined;

  completeExternalLoginText: string | undefined;

  isPollingForLogin = false;

  lastLoginMethod: string | undefined;

  facebookPopupWindow: Window | null = null;

  samlPopupWindow: Window | null = null;

  pollingStartedAt: number | undefined;

  hasIssuedLogout = false;

  sessionPrefix = "session_";

  sessionStorage = window.localStorage;

  browserFingerprint: string | undefined;
  browserFingerprintConfidence: number | undefined;
  browserFingerprintPromise: Promise<void> | undefined;
  private fallbackBrowserId: string | undefined;
  private loginCheckPromise: Promise<YpUserData | void> | undefined;
  private loginCheckToken = 0;
  hasCompletedInitialLoginCheck = false;

  constructor(serverApi: YpServerApi, skipRegularInit = false) {
    super();
    this.serverApi = serverApi;
    this._setupBrowserFingerprint();
    if (!skipRegularInit) {
      if (!window.location.pathname.startsWith("/survey/")) {
        this.checkLogin();
      } else {
        console.log("Not checking login in survey mode");
      }
      this.addGlobalListener(
        "yp-forgot-password",
        this._forgotPassword.bind(this)
      );
      this.addGlobalListener(
        "yp-reset-password",
        this._resetPassword.bind(this)
      );
      this.addGlobalListener("yp-logged-in", this._onUserChanged.bind(this));
    }
  }

  getBrowserId() {
    try {
      var currentId = localStorage.getItem("yp-brid");

      if (!currentId) {
        currentId = this._generateRandomString(32);
        if (currentId) localStorage.setItem("yp-brid", currentId);
        else console.error("Could not generate browser id");
      }

      return currentId;
    } catch (error) {
      console.warn("Could not persist browser id", error);
      if (!this.fallbackBrowserId) {
        this.fallbackBrowserId =
          this._generateRandomString(32) || "browser-id-unavailable";
      }
      return this.fallbackBrowserId;
    }
  }

  _setupBrowserFingerprint() {
    try {
      this.browserFingerprintPromise = FingerprintJS.load({
        monitoring: false,
      })
        .then((fp) => fp.get())
        .then((result) => {
          this.browserFingerprint = result.visitorId;
          this.browserFingerprintConfidence = result.confidence.score;
        })
        .catch((error) => {
          console.error(error);
        });
    } catch (error) {
      console.error(error);
    }
  }

  async ensureBrowserFingerprint() {
    if (this.browserFingerprintPromise && !this.browserFingerprint) {
      await this.browserFingerprintPromise;
    }
  }

  async getBrowserFingerprintData(prefix: string) {
    await this.ensureBrowserFingerprint();
    const browserId = this.getBrowserId() || "";

    return {
      [`${prefix}BaseId`]: browserId,
      [`${prefix}ValCode`]: this.browserFingerprint,
      [`${prefix}Conf`]: this.browserFingerprintConfidence ?? 0,
    };
  }

  _generateRandomString(length: number) {
    if (!length) length = 36;
    if (window.crypto) {
      var a = window.crypto.getRandomValues(new Uint32Array(3)),
        token = "";
      for (var i = 0, l = a.length; i < l; i++) token += a[i].toString(36);
      return token;
    } else {
      console.log("Not checking login in survey mode");
      return null;
    }
  }

  sessionHas(key: string) {
    const prefixed_key = this.sessionPrefix + key;
    const value = this.sessionStorage.getItem(prefixed_key);
    return value !== null;
  }

  sessionGet(key: string) {
    const prefixed_key = this.sessionPrefix + key;
    const value = this.sessionStorage.getItem(prefixed_key);
    let parsed;
    if (value) {
      try {
        parsed = JSON.parse(value);
      } catch (e) {
        parsed = null;
      }
    }
    return parsed;
  }

  sessionSet(key: string, value: string | object) {
    const prefixed_key = this.sessionPrefix + key;
    const stringfied = JSON.stringify(value);
    this.sessionStorage.setItem(prefixed_key, stringfied);
  }

  sessionUnset(key: string) {
    const prefixed_key = this.sessionPrefix + key;
    this.sessionStorage.removeItem(prefixed_key);
  }

  sessionClear() {
    this.sessionStorage.clear();
  }

  loginForAcceptInvite(
    editDialog: HTMLElement,
    token: string,
    email: string,
    collectionConfiguration: object | undefined
  ) {
    this.cancelLoginActions();
    this.loginForAcceptInviteParams = { editDialog: editDialog, token: token };
    this.openUserlogin(email, collectionConfiguration);
  }

  loginForEdit(
    editDialog: HTMLElement,
    newOrUpdate: boolean,
    params: object,
    refreshFunction: Function
  ) {
    this.cancelLoginActions();
    this.loginForEditParams = {
      editDialog: editDialog,
      newOrUpdate: newOrUpdate,
      params: params,
      refreshFunction: refreshFunction,
    };
    this.openUserlogin();
  }

  loginForNewPoint(
    postPointsElement: HTMLElement,
    params: { value: number; content: string }
  ) {
    this.cancelLoginActions();
    this.loginForNewPointParams = {
      postPointsElement: postPointsElement,
      params: params,
    };
    this.openUserlogin();
  }

  loginForEndorse(post: YpPostData, value: number) {
    this.cancelLoginActions();
    const route = location.href;
    this.loginForEndorseParams = { postId: post.id, groupId: post.group_id, route, value };
    this.endorsementNavigation = new AbortController();
    const { signal } = this.endorsementNavigation;
    const cancelOnNavigation = () => {
      if (location.href !== route) this.cancelLoginEndorsement();
    };
    window.addEventListener("location-changed", cancelOnNavigation, { signal });
    window.addEventListener("popstate", cancelOnNavigation, { signal });
    this.openUserlogin();
  }

  cancelLoginEndorsement() {
    this.endorsementNavigation?.abort();
    this.endorsementNavigation = undefined;
    this.loginForEndorseParams = null;
  }

  private async resumeLoginEndorsement() {
    const intent = this.loginForEndorseParams;
    if (!intent || intent.owner) return;
    if (!this.user || !this.loggedIn() || intent.route !== location.href ||
        this.endorsementPostsIndex[intent.postId]?.value) {
      this.cancelLoginEndorsement();
      return;
    }

    // Admin rights can replace the card during login or fingerprint lookup.
    // Offer the vote to the active control only once it can send synchronously.
    intent.owner = this.user;
    try {
      intent.fingerprint = await this.getBrowserFingerprintData("endorsement");
    } catch {
      if (this.loginForEndorseParams === intent) {
        this.cancelLoginEndorsement();
        this.showToast(this.t("voteFailed"));
      }
      return;
    }
    if (this.loginForEndorseParams === intent) {
      this.fireGlobal("yp-resume-endorsement", intent.postId);
    }
  }

  takeLoginEndorsement(post: YpPostData) {
    const intent = this.loginForEndorseParams;
    if (!intent?.fingerprint || intent.postId !== post.id) return;
    this.cancelLoginEndorsement();
    if (intent.route !== location.href || intent.groupId !== post.group_id ||
        intent.owner !== this.user || !this.loggedIn() || this.endorsementPostsIndex[post.id]?.value) return;
    return { value: intent.value, fingerprint: intent.fingerprint };
  }

  loginForRatings(postActionElement: YpPostRatingsInfo) {
    if (!postActionElement.post) return;
    this.cancelLoginActions();
    this.loginForRatingsParams = { postActionElement, postId: postActionElement.post.id, route: location.href };
    this.openUserlogin();
  }

  loginForPointQuality(
    pointActionElement: HTMLElement,
    params: { value: number }
  ) {
    this.cancelLoginActions();
    this.loginForPointQualityParams = {
      pointActionElement: pointActionElement,
      params: params,
    };
    this.openUserlogin();
  }

  loginForMembership(
    membershipActionElement: HTMLElement,
    params: { value: string; content: string }
  ) {
    this.cancelLoginActions();
    this.loginForMembershipParams = {
      membershipActionElement: membershipActionElement,
      params: params,
    };
    this.openUserlogin();
  }

  loginFor401(refreshFunction: Function | undefined) {
    this.cancelLoginActions();
    this.loginFor401refreshFunction = refreshFunction;
    this.openUserlogin();
  }

  loginForNewPost(groupId: number, configuration: YpGroupConfiguration | undefined) {
    this.cancelLoginActions();
    this.loginForNewPostGroupId = groupId;
    this.openUserlogin(undefined, configuration);
  }

  loginForNotificationSettings() {
    this.cancelLoginActions();
    this.loginForNotificationSettingsParams = true;
    this.openUserlogin();
  }

  private loginRequest?: symbol;

  private cancelLoginActions() {
    this.loginRequest = undefined;
    this.cancelLoginEndorsement();
    this.loginForAcceptInviteParams = null;
    this.loginForEditParams = null;
    this.loginForNewPointParams = null;
    this.loginForRatingsParams = null;
    this.loginForPointQualityParams = null;
    this.loginForMembershipParams = null;
    this.loginFor401refreshFunction = undefined;
    this.loginForNewPostGroupId = null;
    this.loginForNotificationSettingsParams = false;
  }

  openUserlogin(
    email: string | undefined = undefined,
    collectionConfiguration: object | undefined = undefined,
    redirectToURL: string | undefined = undefined
  ) {
    // A direct sign-in can also supersede a request with a deferred action.
    if (this.loginRequest) this.cancelLoginActions();
    const request = this.loginRequest = Symbol();
    const cancel = () => {
      if (request === this.loginRequest) this.cancelLoginActions();
    };
    const open = () => {
      if (request !== this.loginRequest) return;
      window.appDialogs.getDialogAsync("userLogin", (dialog: YpLogin) => {
        if (request !== this.loginRequest) return;
        dialog.setup(this._handleLogin.bind(this), window.appGlobals.domain!, cancel);
        dialog.openDialog(redirectToURL, email, collectionConfiguration);
      }, cancel);
    };
    if (window.appDialogs) open();
    else document.addEventListener("yp-app-dialogs-ready", open, { once: true });
  }

  autoAnonymousLogin() {
    setTimeout(() => {
      if (this.user == null) {
        window.appDialogs.getDialogAsync("userLogin", (dialog: YpLogin) => {
          dialog.setup(this._handleLogin.bind(this), window.appGlobals.domain!);
          dialog.anonymousLogin();
        });
      } else {
        console.log("Not doing auto anon login as user already exists");
      }
    }, 1);
  }

  _closeUserLogin() {
    window.appDialogs.closeDialog("userLogin");
  }

  _setUserLoginSpinner() {
    window.appDialogs.getDialogAsync("userLogin", (dialog: YpLogin) => {
      dialog.userSpinner = false;
    });
  }

  _handleLogin(user: YpUserData) {
    this._closeUserLogin();
    this.setLoggedInUser(user);
    if (user.profile_data && user.profile_data.isAnonymousUser) {
      console.debug("Do not fetch admin or memberships for anonymous users");
    } else {
      this.getAdminRights();
      this.getPromoterRights();
      this.getMemberShips();
      this.toastLoginTextCombined =
        this.t("user.loginCompleteFor") + " " + this.user?.name;
      this.fireGlobal("yp-open-toast", { text: this.toastLoginTextCombined });
    }

    this._checkLoginForParameters();

    // Redirect to another local service after login, for example the analytics app
    setTimeout(() => {
      if (
        window.appGlobals.originalQueryParameters &&
        window.appGlobals.originalQueryParameters["raLogin"]
      ) {
        window.location.href = window.appGlobals.originalQueryParameters[
          "raLogin"
        ] as string;
      }
    });

    setTimeout(() => {
      this._checkRegistrationAnswers(user);
    }, 450);
  }

  _checkLoginForParameters() {
    this.loginRequest = undefined;
    if (this.loginForEditParams) {
      const loginParams = this.loginForEditParams;
      this.loginForEditParams = null;
      // TODO: Remove any
      window.appDialogs.getDialogAsync(
        loginParams.editDialog as any,
        (dialog: any) => {
          dialog.setup(null, true, loginParams.refreshFunction);
          dialog.open("new", loginParams.params);
        }
      );
    } else if (this.loginForNewPointParams) {
      const newPointParams = this.loginForNewPointParams;
      //newPointParams.postPointsElement.addPoint(newPointParams.params.content, newPointParams.params.value);
      this.loginForNewPointParams = null;
    } else if (this.loginForEndorseParams) {
      void this.resumeLoginEndorsement();
    } else if (this.loginForRatingsParams) {
      const ratingsParams = this.loginForRatingsParams;
      this.loginForRatingsParams = null;
      ratingsParams.postActionElement.openRatingsDialog(ratingsParams);
    } else if (this.loginForPointQualityParams) {
      const pointQualityParams = this.loginForPointQualityParams;
      this.loginForPointQualityParams = null;
      (
        pointQualityParams.pointActionElement as YpPointActions
      ).generatePointQualityFromLogin(pointQualityParams.params.value);
    } else if (this.loginForMembershipParams) {
      const membershipParams = this.loginForMembershipParams;
      //(membershipParams.membershipActionElement as YpMemberships).generateMembershipFromLogin(membershipParams.params.value);
      this.loginForMembershipParams = null;
    } else if (this.loginForNewPostGroupId) {
      const groupId = this.loginForNewPostGroupId;
      this.loginForNewPostGroupId = null;
      YpNavHelpers.redirectTo(`/group/${groupId}/new_post`);
    } else if (this.loginForAcceptInviteParams) {
      const acceptInviteParams = this.loginForAcceptInviteParams;
      this.loginForAcceptInviteParams = null;
      // TODO: Remove any
      window.appDialogs.getDialogAsync("acceptInvite", (dialog: any) => {
        dialog.reOpen(acceptInviteParams.token);
        dialog.afterLogin(acceptInviteParams.token);
      });
    } else if (this.loginFor401refreshFunction) {
      const refresh = this.loginFor401refreshFunction;
      this.loginFor401refreshFunction = undefined;
      refresh.call(this);
    } else if (this.loginForNotificationSettingsParams) {
      this.loginForNotificationSettingsParams = false;
      this.openNotificationSettings();
    }
  }

  openNotificationSettings() {
    // TODO: Remove any
    window.appDialogs.getDialogAsync("userEdit", (dialog: any) => {
      dialog.setup(window.appUser.user, false, null, true);
      dialog.open("edit", { userId: window.appUser.user?.id });
    });
  }

  _forgotPassword(event: CustomEvent) {
    // TODO: Remove any
    window.appDialogs.getDialogAsync("forgotPassword", (dialog: any) => {
      dialog.open(event.detail);
    });
  }

  _resetPassword(event: CustomEvent) {
    // TODO: Remove any
    window.appDialogs.getDialogAsync("resetPassword", (dialog: any) => {
      dialog.open(event.detail);
    });
  }

  setLoggedInUser(user: YpUserData, loginMethod = this.lastLoginMethod) {
    this.loginCheckToken++;
    if (this.loginForEndorseParams?.owner) this.cancelLoginEndorsement();
    this.user = user;
    this.fireGlobal("yp-logged-in", this.user);

    // TODO: Look at this. Fire another signal a bit later in case some components had not set up their listeners
    //setTimeout(() => {
    //  this.fireGlobal('yp-logged-in', this.user);
    //}, 1000);

    window.appGlobals.analytics.sendLoginAndSignup(
      user.id,
      "Login Success",
      loginMethod || "Email"
    );
    this.lastLoginMethod = undefined;
    if (user && user.profile_data && user.profile_data.isAnonymousUser) {
      window.appGlobals.setAnonymousUser(user);
    } else {
      window.appGlobals.setAnonymousUser(undefined);
    }

  }

  removeAnonymousUser() {
    console.log("Remove anon user");
    this.removeUserSession();
  }

  removeUserSession() {
    if (this.user) this.cancelLoginActions();
    this.loginCheckToken += 1;
    this.sessionUnset("user");
    this.user = null;
    window.appGlobals.setAnonymousUser(undefined);
    this.fireGlobal("yp-logged-in", null);
  }

  loggedIn() {
    let isCorrectLoginProviderAndAgency = true;
    if (window.appGlobals.currentForceSaml && window.appGlobals.currentGroup) {
      if (!YpAccessHelpers.checkGroupAccess(window.appGlobals.currentGroup)) {
        if (this.user) {
          if (this.user.loginProvider !== "saml")
            isCorrectLoginProviderAndAgency = false;

          if (
            window.appGlobals.currentGroup &&
            window.appGlobals.currentGroup.configuration &&
            window.appGlobals.currentGroup.configuration
              .forceSecureSamlEmployeeLogin
          ) {
            if (!this.user.isSamlEmployee) {
              isCorrectLoginProviderAndAgency = false;
            }
          }
        } else {
          isCorrectLoginProviderAndAgency = false;
        }
      }
    }
    return this.user != null && isCorrectLoginProviderAndAgency;
  }

  async setLocale(locale: string) {
    const saved = await this.serverApi.setLocale({ locale }).catch(() => null);
    if (saved !== true) {
      this.showToast(this.t(navigator.onLine ? "submissionFailed" : "youAreOfflineCantSend"));
    }
  }

  cancelLoginPolling() {
    this.pollingStartedAt = undefined;
  }

  _closeAllPopups() {
    if (this.facebookPopupWindow) {
      try {
        this.facebookPopupWindow.close();
      } catch (error) {
        console.error(error);
      }
      this.facebookPopupWindow = null;
    }
    if (this.samlPopupWindow) {
      try {
        this.samlPopupWindow.close();
      } catch (error) {
        console.error(error);
      }
      this.samlPopupWindow = null;
    }
  }

  async pollForLogin() {
    if (this.pollingStartedAt) {
      const startedAt = this.pollingStartedAt;
      const user = (await this.serverApi.isloggedin()) as YpUserData | void;
      if (this.pollingStartedAt !== startedAt) return;
      if (user && user.notLoggedIn === true) {
        const timeSpent = Date.now() - this.pollingStartedAt;
        if (timeSpent < 5 * 60 * 1000) {
          setTimeout(() => {
            this.pollForLogin();
          }, 1200);
        } else {
          this.pollingStartedAt = undefined;
        }
      } else if (isSessionUser(user) && !user.profile_data?.isAnonymousUser) {
        this.cancelLoginPolling();
        const verification = this.facebookPopupWindow ? this.loginFromFacebook()
          : this.samlPopupWindow ? this.loginFromSaml() : undefined;
        this._closeAllPopups();
        // The login dialog closes on this event. A popup still needs its
        // final session check, which can fail after a successful poll.
        const confirmed = verification ? await verification : user;
        if (confirmed && (!verification || (confirmed === this.user && this.loggedIn()))) {
          this.fireGlobal("yp-logged-in-via-polling", confirmed);
        }
      } else {
        this.cancelLoginPolling();
        this._setUserLoginSpinner();
      }
    } else {
      console.error("Unkown state in polling...");
      this._closeAllPopups();
      this.cancelLoginPolling();
    }
  }

  startPollingForLogin() {
    this.pollingStartedAt = Date.now();
    setTimeout(() => {
      this.pollForLogin();
    }, 1000);
  }

  loginFromFacebook() {
    this.cancelLoginPolling();
    this.lastLoginMethod = "Facebook";
    return this._completeExternalLogin(this.t("user.loggedInWithFacebook"));
  }

  loginFromSaml() {
    this.cancelLoginPolling();
    this.lastLoginMethod = "Saml2";
    return this._completeExternalLogin(this.t("user.loggedInWithSaml"));
  }

  _completeExternalLogin(fromString: string) {
    this.completeExternalLoginText = fromString;
    const verification = this.checkLogin(true);
    this._setUserLoginSpinner();
    return verification;
  }

  checkLogin(forceRefresh = false) {
    if (forceRefresh) {
      this.loginCheckToken += 1;
      this.loginCheckPromise = undefined;
    }
    if (!this.loginCheckPromise) {
      const loginCheckToken = this.loginCheckToken;
      const loginCheckPromise = this.isloggedin(loginCheckToken)
        .catch((error) => {
          console.error("Error checking login", error);
          return undefined;
        })
        .finally(() => {
          this.hasCompletedInitialLoginCheck = true;
          this.fireGlobal("yp-login-check-complete", this.loggedIn());
          if (this.loginCheckPromise === loginCheckPromise) {
            this.loginCheckPromise = undefined;
          }
        });
      this.loginCheckPromise = loginCheckPromise;
    }
    this.getMemberShips();
    this.getAdminRights();
    this.getPromoterRights();
    return this.loginCheckPromise;
  }

  // Standalone survey pages skip the normal startup checks. Resolve just the
  // session, without starting admin requests or completing a login action.
  async verifySurveySession(signal: AbortSignal) {
    const version = this.loginCheckToken;
    const session = await (this.loginCheckPromise ?? this.serverApi.isloggedin());
    if (signal.aborted) return;
    if (version !== this.loginCheckToken) {
      // An intervening login or logout owns the new session.
      if (this.user !== undefined) return;
      throw new Error("Survey session was superseded");
    }
    if (session?.notLoggedIn === true && !session.error && !session.isError && session.id == null) return;
    if (!isSessionUser(session)) throw new Error("Unable to verify survey session");
    if (session.profile_data?.isAnonymousUser) {
      // The group's settings decide whether to activate this guest in the UI.
      window.appGlobals.setAnonymousUser(session);
    } else {
      this.setLoggedInUser(session);
    }
  }

  async ensureLoginChecked() {
    if (this.loggedIn()) {
      return true;
    }

    if (!this.hasCompletedInitialLoginCheck || this.loginCheckPromise) {
      await (this.loginCheckPromise || this.checkLogin());
    }

    return this.loggedIn();
  }

  recheckAdminRights() {
    this.getAdminRights();
    this.getPromoterRights();
  }

  async getPromoterRights() {
    const response = (await this.serverApi.getPromoterRights()) as
      | YpPromoterRights
      | void
      | boolean;

    if (response) {
      this.promoterRights = response as YpPromoterRights;
      this.fireGlobal("yp-got-promoter-rights", true);
    } else {
      this.promoterRights = undefined;
      this.fireGlobal("yp-got-promoter-rights", false);
    }
  }

  // Only retain changes for the lifetime of each outstanding session request.
  trackEndorsementChanges() {
    const checks = this.endorsementChecks ??= new Set<Set<number>>();
    const changed = new Set<number>();
    checks.add(changed);
    return { changed, stop: () => checks.delete(changed) };
  }

  updateEndorsementForPost(
    postId: number,
    newEndorsement: YpEndorsement,
    group: YpGroupData | undefined = undefined
  ) {
    if (!this.user) return;
    const votes = this.user.Endorsements ??= [];
    const index = votes.findIndex(vote => Number(vote.post_id) === postId);
    const previous = votes[index];
    const groupId = newEndorsement.Post?.group_id ?? newEndorsement.group_id ??
      group?.id ?? previous?.Post?.group_id ?? previous?.group_id;
    if (index !== -1) votes.splice(index, 1);
    if (newEndorsement.value) votes.push({ ...newEndorsement, group_id: groupId });
    this._updateEndorsementPostsIndex(this.user);
    this.endorsementChecks?.forEach(changed => changed.add(postId));

    if (group && groupVoteLimit(group.configuration?.maxNumberOfGroupVotes)) {
      this.calculateVotesLeftForGroup(group);
    } else {
      if (groupId) this.groupCurrentVoteCountIndex[groupId] = this.countVotesForGroup(groupId);
      this.fireGlobal("yp-got-endorsements-and-qualities", null);
    }
  }

  private countVotesForGroup(groupId: number) {
    return countPositiveVotes(this.user?.Endorsements, groupId);
  }

  calculateVotesLeftForGroup(group: YpGroupData) {
    if (!this.user) return;
    const lastVoteCount = this.groupCurrentVoteCountIndex[group.id] ?? 0;
    const count = this.countVotesForGroup(group.id);
    this.groupCurrentVoteCountIndex[group.id] = count;

    const limit = groupVoteLimit(group.configuration?.maxNumberOfGroupVotes);
    if (limit && lastVoteCount !== count) {
      const text = `${this.t("youHaveUsed")} ${count} ${this.t("ofNumber")} ${limit} ${this.t("votesForGroup")}`;
      window.appDialogs?.getDialogAsync("masterToast", (toast: YpSnackbar) => {
        toast.labelText = text;
        toast.open = true;
        toast.timeoutMs = 4000;
      });
    }
    this.fireGlobal("yp-got-endorsements-and-qualities", {
      maxGroupId: group.id,
      groupCurrentVoteCount: count,
    });
  }

  _updateEndorsementPostsIndex(user: YpUserData) {
    this.endorsementPostsIndex = {};
    for (const vote of user.Endorsements ?? []) {
      this.endorsementPostsIndex[vote.post_id] = vote;
    }
  }

  private resetVoteIndexes(user: YpUserData) {
    this._updateEndorsementPostsIndex(user);
    this.groupCurrentVoteCountIndex = {};
    for (const vote of user.Endorsements ?? []) {
      const groupId = vote.Post?.group_id ?? vote.group_id;
      if (groupId && vote.value > 0) {
        this.groupCurrentVoteCountIndex[groupId] = (this.groupCurrentVoteCountIndex[groupId] ?? 0) + 1;
      }
    }
  }

  reconcileEndorsements(
    session: YpUserData,
    postId?: number,
    groupId?: number,
    changed?: ReadonlySet<number>
  ) {
    // An ID-only login check carries no vote information. An empty array
    // explicitly confirms the user has no votes, including after an undo.
    if (!this.user || session.id !== this.user.id || !Array.isArray(session.Endorsements)) return;
    // A local confirmation after the request started supersedes only that post.
    // An undo has no remaining local record, so omit its old server entry too.
    const fresh = session.Endorsements.filter(vote => !changed?.has(Number(vote.post_id)));
    const reconciled = fresh.map(vote => {
      if (vote.Post?.group_id || vote.group_id) return vote;
      // Retain group information when the session only supplies post IDs.
      const known = this.endorsementPostsIndex[vote.post_id];
      const saved = Number(vote.post_id) === postId ? groupId : undefined;
      return { ...vote, group_id: saved ?? known?.Post?.group_id ?? known?.group_id ??
        window.appGlobals.cache?.postItemsCache?.[vote.post_id]?.group_id };
    });
    for (const id of changed ?? []) {
      const current = this.endorsementPostsIndex[id];
      if (current) reconciled.push(current);
    }
    this.user.Endorsements = reconciled;
    this.resetVoteIndexes(this.user);
    this.fireGlobal("yp-got-endorsements-and-qualities", null);
  }

  _updateRatingPostsIndex(user: YpUserData) {
    if (user && user.Ratings && user.Ratings.length > 0) {
      this.ratingPostsIndex = {};
      for (let i = 0; i < user.Ratings.length; i++) {
        if (!this.ratingPostsIndex[user.Ratings[i].post_id])
          this.ratingPostsIndex[user.Ratings[i].post_id] = {};
        this.ratingPostsIndex[user.Ratings[i].post_id][
          user.Ratings[i].type_index
        ] = user.Ratings[i];
      }
    } else {
      this.ratingPostsIndex = {};
    }
  }

  updateRatingForPost(
    postId: number,
    typeIndex: number,
    newRating: YpRatingData | undefined
  ) {
    if (this.user) {
      if (!this.user.Ratings) {
        this.user.Ratings = [];
      }

      let hasChanged = false;
      for (let i = 0; i < this.user.Ratings.length; i++) {
        if (
          this.user.Ratings[i].post_id === postId &&
          this.user.Ratings[i].type_index === typeIndex
        ) {
          if (newRating) {
            this.user.Ratings[i] = newRating;
          } else {
            this.user.Ratings.splice(i, 1);
          }
          hasChanged = true;
          break;
        }
      }
      if (!hasChanged && newRating) this.user.Ratings.push(newRating);
      this._updateRatingPostsIndex(this.user);
    } else {
      console.error("Can't find user for updateRatingForPost");
    }
  }

  updatePointQualityForPost(pointId: number, newPointQuality: YpPointQuality) {
    if (this.user) {
      const qualities = this.user.PointQualities ??= [];
      const index = qualities.findIndex(quality => quality.point_id === pointId);
      if (index >= 0) qualities.splice(index, 1);
      if (newPointQuality.value) qualities.push(newPointQuality);
      this._updatePointQualitiesIndex(this.user);
      this.fireGlobal("yp-got-endorsements-and-qualities", null);
    } else {
      console.error("Can't find user for updatePointQualityForPost");
    }
  }

  _updatePointQualitiesIndex(user: YpUserData) {
    if (user && user.PointQualities && user.PointQualities.length > 0) {
      this.pointQualitiesIndex = {};
      for (let i = 0; i < user.PointQualities.length; i++) {
        this.pointQualitiesIndex[user.PointQualities[i].point_id] =
          user.PointQualities[i];
      }
    } else {
      this.pointQualitiesIndex = {};
    }
  }

  _onUserChanged(event: CustomEvent) {
    const user = event.detail;
    if (user) {
      this.resetVoteIndexes(user);
      this._updatePointQualitiesIndex(user);
      this._updateRatingPostsIndex(user);
    } else {
      this.groupCurrentVoteCountIndex = {};
      this.endorsementPostsIndex = {};
      this.pointQualitiesIndex = {};
      this.ratingPostsIndex = {};
    }
    this.fireGlobal("yp-got-endorsements-and-qualities", null);
  }

  async logout() {
    if (this.hasIssuedLogout) return false;
    const ownerId = this.user?.id;
    this.hasIssuedLogout = true;
    try {
      const result = await this.serverApi.logout();
      if (ownerId !== this.user?.id) return false;
      if (result !== true) throw new Error("Sign-out not confirmed");
      this.removeUserSession();
      window.location.reload();
      return true;
    } catch {
      if (ownerId === this.user?.id) {
        this.fireGlobal("yp-open-toast", { text: this.t("logoutUnconfirmed") });
      }
      return false;
    } finally {
      this.hasIssuedLogout = false;
    }
  }

  checkRegistrationAnswersCurrent() {
    if (this.user) {
      this._checkRegistrationAnswers(this.user);
    }
  }

  setHasRegistrationAnswers() {
    if (this.user) {
      this.user.hasRegistrationAnswers = true;
    }
  }

  _checkRegistrationAnswers(user: YpUserData) {
    if (
      user &&
      !user.notLoggedIn &&
      window.appGlobals.registrationQuestionsGroup &&
      !user.hasRegistrationAnswers &&
      (!window.appGlobals.currentAnonymousUser ||
        (window.appGlobals.currentAnonymousUser &&
          window.appGlobals.registrationQuestionsGroup.configuration
            .anonymousAskRegistrationQuestions))
    ) {
      const group = window.appGlobals.registrationQuestionsGroup;
      window.appDialogs.getDialogAsync<YpRegistrationQuestionsDialog>("registrationQuestions", dialog => {
        if (this.user?.id === user.id && window.appGlobals.registrationQuestionsGroup?.id === group.id &&
            !this.user.hasRegistrationAnswers) return dialog.open(group);
        return;
      });
    } else {
      this.fireGlobal("yp-registration-questions-done");
    }
  }

  async isloggedin(loginCheckToken = this.loginCheckToken) {
    // A failed or superseded callback must not complete on a later refresh.
    const externalLoginText = this.completeExternalLoginText;
    const loginMethod = this.lastLoginMethod;
    this.completeExternalLoginText = this.lastLoginMethod = undefined;
    const user = (await this.serverApi.isloggedin()) as YpUserData | void;
    if (loginCheckToken !== this.loginCheckToken) return;

    if (user && user.notLoggedIn === true) {
      this.removeUserSession();
    } else if (!isSessionUser(user)) {
      return;
    } else if (user.profile_data?.isAnonymousUser) {
      if (externalLoginText) return;
      setTimeout(() => {
        if (loginCheckToken !== this.loginCheckToken) return;
        if (window.appGlobals.currentAnonymousGroup) {
          this.setLoggedInUser(user);
        } else {
          window.appGlobals.setAnonymousUser(user);
        }
      }, 500);
    } else {
      this.setLoggedInUser(user, loginMethod);
    }

    const confirmEmail = !user.missingEmail && user.profile_data?.saml_show_confirm_email_completed === false;
    if (user.missingEmail || confirmEmail) {
      window.appDialogs.getDialogAsync<YpMissingEmail>("missingEmail", dialog => {
        dialog.open(confirmEmail, confirmEmail ? user.email ?? "" : "");
      });
    }

    window.appGlobals.currentSamlDeniedMessage = user.customSamlDeniedMessage || undefined;
    window.appGlobals.currentSamlLoginMessage = user.customSamlLoginMessage || undefined;
    window.appGlobals.currentForceSaml = !!user.forceSecureSamlLogin;

    if (externalLoginText && user === this.user && this.loggedIn()) {
      const text = loginMethod === "Saml2"
        ? this.t("user.loginCompleteFor") + " " + user.name
        : externalLoginText;
      window.appGlobals.notifyUserViaToast(text);
      this._closeUserLogin();
      this._checkLoginForParameters();
      setTimeout(() => {
        if (this.user === user && this.loggedIn()) this._checkRegistrationAnswers(user);
      }, 250);
    }

    return user;
  }

  async getAdminRights() {
    const response = (await this.serverApi.getAdminRights()) as
      | YpAdminRights
      | void
      | boolean;

    if (response) {
      this.adminRights = response as YpAdminRights;
      this.fireGlobal("yp-got-admin-rights", true);

      //TODO: Check this outFire another signal a bit later in case some components had not set up their listeners TODO: Find a better way
      /*setTimeout(() => {
        this.fireGlobal('yp-got-admin-rights', true);
      }, 1000);*/
    } else {
      if (this.adminRights) {
        this.adminRights = undefined;
        this.fireGlobal("yp-got-admin-rights", false);
      }
    }
    this.fireGlobal("yp-have-checked-admin-rights");
  }

  _updateMembershipsIndex(memberships: YpMemberships) {
    if (memberships) {
      let i;
      this.membershipsIndex = { groups: {}, communities: {}, domains: {} };
      for (i = 0; i < memberships.GroupUsers.length; i++) {
        this.membershipsIndex.groups[memberships.GroupUsers[i].id] = true;
      }
      for (i = 0; i < memberships.CommunityUsers.length; i++) {
        this.membershipsIndex.communities[memberships.CommunityUsers[i].id] =
          true;
      }
      for (i = 0; i < memberships.DomainUsers.length; i++) {
        this.membershipsIndex.domains[memberships.DomainUsers[i].id] = true;
      }
    } else {
      this.membershipsIndex = { groups: {}, communities: {}, domains: {} };
    }
  }

  async getMemberShips() {
    const response = (await this.serverApi.getMemberships()) as
      | YpMemberships
      | void
      | boolean;
    if (response) {
      this.memberships = response as YpMemberships;
      this._updateMembershipsIndex(this.memberships);
      this.fireGlobal("yp-got-memberships", true);
    } else if (this.memberships) {
      this.memberships = undefined;
      this.fireGlobal("yp-got-memberships", false);
    }
  }
}
