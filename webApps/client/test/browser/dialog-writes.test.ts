import { expect, fixture, fixtureCleanup, oneEvent } from "@open-wc/testing/pure";
import { YpServerApi } from "../../src/common/YpServerApi.js";
import { YpApiActionDialog } from "../../src/yp-api-action-dialog/yp-api-action-dialog.js";
import { YpLogin } from "../../src/yp-user/yp-login.js";
import { YpForgotPassword } from "../../src/yp-user/yp-forgot-password.js";
import { YpResetPassword } from "../../src/yp-user/yp-reset-password.js";
import { YpAcceptInvite } from "../../src/yp-user/yp-accept-invite.js";
import type { YpRegistrationQuestions } from "../../src/yp-user/yp-registration-questions.js";
import type { YpStructuredQuestionEdit } from "../../src/yp-survey/yp-structured-question-edit.js";
import { YpRegistrationQuestionsDialog } from "../../src/yp-user/yp-registration-questions-dialog.js";

const originalFetch = window.fetch;
const disconnected = async () => { throw new TypeError("connection lost"); };

describe("failed writes in dialogs", () => {
  beforeEach(() => {
    window.serverApi = new YpServerApi();
    window.appGlobals = {
      locale: "en", theme: {}, i18nTranslation: { t: (key: string) => key },
      analytics: { sendLoginAndSignup() {} }, activity() {}, notifyUserViaToast() {},
      serverApi: window.serverApi,
    } as unknown as typeof window.appGlobals;
    window.appUser = { loggedIn: () => false, cancelLoginPolling() {} } as unknown as typeof window.appUser;
    window.fetch = disconnected;
  });

  afterEach(() => {
    window.fetch = originalFetch;
    fixtureCleanup();
  });

  it("can return to sign-in as soon as registration opens", async () => {
    const login = new YpLogin();
    login.dialogMode = true;
    await fixture(login);
    const [signIn, registration] = login.renderRoot.querySelectorAll("md-dialog");
    await signIn.show();
    const registering = oneEvent(registration, "open");
    void login.openCreateUser();
    await registering;
    expect(signIn.open).to.equal(false);

    const returning = oneEvent(signIn, "open");
    void login.cancelRegistration();
    await returning;
    expect(registration.open).to.equal(false);
    expect(signIn.open).to.equal(true);
  });

  it("releases the login and registration controls after a lost connection", async () => {
    const login = new YpLogin();
    login.credentials = { email: "test@example.org" };
    login.isSending = true;
    await login._loginUser();
    expect(login.isSending).to.equal(false);
    login.isSending = true;
    await login._registerUser();
    expect(login.isSending).to.equal(false);
    window.appGlobals.currentAnonymousGroup = { id: 1 } as YpGroupData;
    expect(await login.anonymousLogin()).to.equal(false);
    expect(login.userSpinner).to.equal(false);
  });

  it("allows password recovery to be retried with the same email", async () => {
    const dialog = await fixture<YpForgotPassword>(new YpForgotPassword());
    dialog.email = "test@example.org";
    await dialog.updateComplete;
    await dialog._validateAndSend();
    expect(dialog.isSending).to.equal(false);
    expect(dialog.emailHasBeenSent).to.equal(false);
    window.fetch = async () => new Response("OK");
    await dialog._validateAndSend();
    expect(dialog.emailHasBeenSent).to.equal(true);
  });

  it("keeps public dialogs and their tokens available after a network failure", async () => {
    const reset = await fixture<YpResetPassword>(new YpResetPassword());
    await reset.open("reset-token");
    reset.password = "fixture-password";
    await reset.updateComplete;
    await reset._validateAndSend();
    expect(reset.shadowRoot!.querySelector("md-dialog")!.open).to.equal(true);
    expect(reset.token).to.equal("reset-token");
    reset.close();

    const invite = await fixture<YpAcceptInvite>(new YpAcceptInvite());
    invite.token = "invitation-token";
    invite.shadowRoot!.querySelector("md-dialog")!.open = true;
    await invite._reallyAcceptInvite();
    expect(invite.shadowRoot!.querySelector("md-dialog")!.open).to.equal(true);
    expect(invite.token).to.equal("invitation-token");
    window.fetch = async () => new Response(null, { status: 404 });
    await invite._reallyAcceptInvite();
    expect(invite.shadowRoot!.querySelector("md-dialog")!.open).to.equal(false);
  });

  it("retries registration with the distinct answers entered under repeated labels", async () => {
    const dialog = await fixture<YpRegistrationQuestionsDialog>(new YpRegistrationQuestionsDialog());
    dialog.registrationQuestionsGroup = { id: 7, configuration: { registrationQuestionsJson: [
      { uniqueId: "optional", type: "radios", text: "Street", radioButtons: [{ text: "Oak Road" }] },
      { uniqueId: "first", type: "textField", text: "Street" },
      { uniqueId: "second", type: "textField", text: "Street" },
    ] } } as YpGroupData;
    await dialog.updateComplete;
    const form = dialog.$$("#registrationQuestions") as YpRegistrationQuestions;
    await form.updateComplete;
    const fields = [...form.renderRoot.querySelectorAll<YpStructuredQuestionEdit>("yp-structured-question-edit")];
    await Promise.all(fields.map(field => field.updateComplete));
    fields[1].setAnswer("Oak Road");
    fields[2].setAnswer("Main Road");
    const submissions: unknown[] = [];
    window.appUser.setHasRegistrationAnswers = () => {};
    window.fetch = async (_, init) => {
      submissions.push(JSON.parse(String(init?.body)).registration_answers);
      return submissions.length === 1 ? new Response(null, { status: 503 }) : new Response("OK");
    };
    expect(await dialog._validateAndSend()).to.equal(false);
    await form.updateComplete;
    await Promise.all(fields.map(field => field.updateComplete));
    expect(fields.map(field => field.getAnswer()?.value)).to.eql([undefined, "Oak Road", "Main Road"]);
    expect(await dialog._validateAndSend()).to.equal(true);
    const expected = [{ Street: "Oak Road" }, { Street: "Main Road" }];
    expect(submissions).to.eql([expected, expected]);
  });

  it("only marks registration complete once the server accepts the answers", async () => {
    const dialog = await fixture<YpRegistrationQuestionsDialog>(new YpRegistrationQuestionsDialog());
    let completed = 0;
    window.appUser.setHasRegistrationAnswers = () => { completed++; };
    Object.assign(dialog.shadowRoot!.querySelector("#registrationQuestions")!, {
      validate: () => true, getAnswers: () => [{ answer: "test" }],
    });
    window.fetch = async () => new Response(null, { status: 503 });
    expect(await dialog._validateAndSend()).to.equal(false);
    window.fetch = disconnected;
    expect(await dialog._validateAndSend()).to.equal(false);
    expect(completed).to.equal(0);
    window.fetch = async () => new Response("OK");
    expect(await dialog._validateAndSend()).to.equal(true);
    expect(completed).to.equal(1);
  });

  it("keeps an action open until deletion is confirmed, then completes exactly once", async () => {
    const dialog = await fixture<YpApiActionDialog>(new YpApiActionDialog());
    let events = 0;
    let callbacks = 0;
    dialog.addEventListener("api-action-finished", () => { events++; });
    dialog.setup("/api/test", "Delete?", () => { callbacks++; });
    await dialog.open();
    window.fetch = async () => new Response(null, { status: 503 });
    await dialog._delete();
    window.fetch = disconnected;
    await dialog._delete();
    expect([events, callbacks]).to.deep.equal([0, 0]);
    expect(dialog.shadowRoot!.querySelector("md-dialog")!.open).to.equal(true);
    window.fetch = async () => new Response(null, { status: 204 });
    await dialog._delete();
    expect([events, callbacks]).to.deep.equal([1, 1]);
  });
});
