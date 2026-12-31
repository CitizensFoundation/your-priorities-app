import { expect, waitUntil } from "@open-wc/testing/pure";
import { YpAppUser } from "../../src/yp-app/YpAppUser.js";
import { YpServerApi } from "../../src/common/YpServerApi.js";

class LoginProbe extends YpAppUser {
  override _setupBrowserFingerprint() {}
  override _setUserLoginSpinner() {}
  override _closeUserLogin() { this.closed++; }
  override _checkRegistrationAnswers(user: YpUserData) { this.registrations.push(user); }
  closed = 0;
  registrations: YpUserData[] = [];
}

const originalFetch = window.fetch;
const identity = { id: 7, name: "Alex", profile_data: {} };
const lost = async () => { throw new TypeError("Connection lost"); };

describe("external login verification", () => {
  let app: LoginProbe;
  let notices: string[];
  let resumed: number[];
  let methods: string[];
  let session: () => Promise<Response>;
  const post = { id: 41, group_id: 1 } as YpPostData;
  const resume = () => {
    const intent = app.takeLoginEndorsement(post);
    if (intent) resumed.push(intent.value);
  };

  beforeEach(() => {
    notices = [];
    resumed = [];
    methods = [];
    window.appGlobals = {
      locale: "en", i18nTranslation: { t: (key: string) => key },
      analytics: { sendLoginAndSignup(_id: number, _event: string, method: string) { methods.push(method); } },
      setAnonymousUser() {},
      notifyUserViaToast(text: string) { notices.push(text); },
    } as unknown as typeof window.appGlobals;
    window.serverApi = new YpServerApi();
    window.appUser = app = new LoginProbe(window.serverApi, true);
    app.openUserlogin = () => {};
    app.loginForEndorse(post, 1);
    document.addEventListener("yp-resume-endorsement", resume);
    session = lost;
    window.fetch = async url => String(url).endsWith("/isloggedin")
      ? session() : Response.json({ GroupUsers: [], CommunityUsers: [], DomainUsers: [] });
  });

  afterEach(() => {
    document.removeEventListener("yp-resume-endorsement", resume);
    window.fetch = originalFetch;
    app.removeUserSession();
  });

  for (const method of ["loginFromFacebook", "loginFromSaml"] as const) {
    it(method + " keeps the dialog and action on a transport failure and completes once on retry", async () => {
      app[method]();
      await app.ensureLoginChecked();
      expect(notices).to.eql([]);
      expect(app.closed).to.equal(0);
      expect(resumed).to.eql([]);
      expect(app.loginForEndorseParams).to.exist;
      expect(app.loggedIn()).to.equal(false);
      session = async () => Response.json(identity);
      app[method]();
      await app.ensureLoginChecked();
      expect(app.user?.id).to.equal(7);
      expect(notices).to.eql([method === "loginFromSaml" ? "user.loginCompleteFor Alex" : "user.loggedInWithFacebook"]);
      expect(app.closed).to.equal(1);
      expect(resumed).to.eql([1]);
      await waitUntil(() => app.registrations.length > 0);
      expect(app.registrations).to.eql([identity]);
      expect(methods).to.eql([method === "loginFromSaml" ? "Saml2" : "Facebook"]);
    });
  }

  it("does not complete a failed attempt on an unrelated session refresh", async () => {
    for (const reply of [new Response("Login page"), new Response(null, { status: 503 }),
      Response.json({ notLoggedIn: true }), Response.json({ name: "Missing ID" }),
      Response.json({ ...identity, isError: true }), Response.json({ ...identity, profile_data: { isAnonymousUser: true } })]) {
      session = async () => reply;
      app.loginFromSaml();
      await app.checkLogin();
      expect(app.loggedIn()).to.equal(false);
    }
    session = async () => Response.json(identity);
    await app.checkLogin(true);
    expect(app.user?.id).to.equal(7);
    expect(methods).to.eql(["Email"]);
    expect(resumed).to.eql([]);
    expect(notices).to.eql([]);
    expect(app.closed).to.equal(0);
  });

  it("keeps the current action on bad credentials and starts a new login for a protected write's 401", async () => {
    window.fetch = async () => new Response("Unauthorized", { status: 401 });
    let opened = 0;
    app.openUserlogin = () => { opened++; };
    app.loginForNewPost(1, undefined);
    await window.serverApi.loginUser({ password: "wrong" });
    expect(app.loginForNewPostGroupId).to.equal(1);

    app.loginForAcceptInvite(document.createElement("div"), "invite", "alex@example.test", undefined);
    await window.serverApi.loginUser({ password: "wrong" });
    expect(app.loginForNewPostGroupId).to.be.null;
    expect(app.loginForAcceptInviteParams?.token).to.equal("invite");
    expect(opened).to.equal(2);

    await window.serverApi.setPointQuality(9, "POST", { value: 1 });
    expect(opened).to.equal(3);
    expect(app.loginForAcceptInviteParams).to.be.null;
  });

  it("dismisses only the vote associated with the failed login request", () => {
    const dialogs = window.appDialogs;
    const dismiss: (() => void)[] = [];
    try {
      window.appDialogs = {
        getDialogAsync(_name: string, _open: unknown, onDismiss: () => void) { dismiss.push(onDismiss); },
      } as unknown as typeof window.appDialogs;
      app.openUserlogin = YpAppUser.prototype.openUserlogin;
      app.loginForEndorse(post, 1);
      app.loginForEndorse({ ...post, id: 42 }, -1);
      dismiss[0]();
      expect(app.loginForEndorseParams?.postId).to.equal(42);
      dismiss[1]();
      expect(app.loginForEndorseParams).to.equal(null);
    } finally {
      window.appDialogs = dialogs;
    }
  });

  it("discards abandoned actions and only consumes the latest request once", () => {
    const dialogs = window.appDialogs;
    const dismiss: (() => void)[] = [];
    const calls: string[] = [];
    const point = { generatePointQualityFromLogin: (value: number) => calls.push("quality " + value) };
    try {
      window.appDialogs = {
        getDialogAsync(name: string, _open: unknown, onDismiss: () => void) {
          if (name === "userLogin") dismiss.push(onDismiss);
          else calls.push(name);
        },
      } as unknown as typeof window.appDialogs;
      app.openUserlogin = YpAppUser.prototype.openUserlogin;
      app.loginForPointQuality(point as unknown as HTMLElement, { value: 1 });
      dismiss[0]();
      app._checkLoginForParameters();
      expect(calls).to.eql([]);
      app.loginForNewPost(1, undefined);
      app.loginForNewPost(1, undefined);
      dismiss[1]();
      expect(app.loginForNewPostGroupId).to.equal(1);
      dismiss[2]();
      expect(app.loginForNewPostGroupId).to.equal(null);

      app.loginFor401(() => calls.push("retry"));
      app.loginForPointQuality(point as unknown as HTMLElement, { value: -1 });
      dismiss[3]();
      app._checkLoginForParameters();
      app._checkLoginForParameters();
      expect(calls).to.eql(["quality -1"]);

      app.loginForNotificationSettings();
      app.openUserlogin();
      dismiss[5]();
      app._checkLoginForParameters();
      expect(calls).to.eql(["quality -1"]);
      app.loginFor401(() => calls.push("retry"));
      app._checkLoginForParameters();
      app._checkLoginForParameters();
      expect(calls).to.eql(["quality -1", "retry"]);
    } finally {
      window.appDialogs = dialogs;
    }
  });

  it("opens missing email and SAML confirmation with the right field and mode", async () => {
    const dialogs = window.appDialogs;
    const shown: [boolean, string][] = [];
    try {
      window.appDialogs = {
        getDialogAsync(name: string, callback: (dialog: { open(confirm: boolean, email: string): void }) => void) {
          expect(name).to.equal("missingEmail");
          callback({ open(confirm, email) { shown.push([confirm, email]); } });
        },
      } as unknown as typeof window.appDialogs;
      session = async () => Response.json({ ...identity, loginProvider: "facebook", missingEmail: true });
      await app.loginFromFacebook();
      session = async () => Response.json({ ...identity, loginProvider: "saml", email: "alex@example.test",
        profile_data: { saml_show_confirm_email_completed: false } });
      await app.loginFromSaml();
      expect(shown).to.eql([[false, ""], [true, "alex@example.test"]]);
    } finally {
      window.appDialogs = dialogs;
    }
  });

  it("ignores a delayed callback after a newer login check takes over", async () => {
    let finish!: (response: Response) => void;
    session = () => new Promise(resolve => { finish = resolve; });
    const verifying = app.loginFromFacebook();
    session = async () => Response.json({ notLoggedIn: true, forceSecureSamlLogin: true });
    await app.checkLogin(true);
    finish(Response.json(identity));
    await verifying;
    expect(app.loggedIn()).to.equal(false);
    expect(window.appGlobals.currentForceSaml).to.equal(true);
    expect(app.closed).to.equal(0);
    expect(notices).to.eql([]);
    expect(resumed).to.eql([]);
  });

  it("does not let a popup poll close the dialog before the final session check", async () => {
    const completed: number[] = [];
    const onLogin = (event: Event) => completed.push((event as CustomEvent<YpUserData>).detail.id);
    document.addEventListener("yp-logged-in-via-polling", onLogin);
    try {
      let polls = 0;
      session = async () => ++polls === 2 ? lost() : Response.json(identity);
      for (const attempt of [1, 2]) {
        app.pollingStartedAt = Date.now();
        app.facebookPopupWindow = { close() {} } as Window;
        await app.pollForLogin();
        await app.ensureLoginChecked();
        expect(polls).to.equal(attempt * 2);
        expect(completed).to.eql(attempt === 1 ? [] : [7]);
        expect(app.closed).to.equal(attempt - 1);
        expect(resumed).to.have.length(attempt - 1);
      }
    } finally {
      document.removeEventListener("yp-logged-in-via-polling", onLogin);
    }
  });
});
