import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import { YpAppUser } from "../../src/yp-app/YpAppUser.js";
import { YpTestHelpers } from "../../src/common/test/setup-app.js";
import type { YpStructuredQuestionEdit } from "../../src/yp-survey/yp-structured-question-edit.js";
import type { YpSurveyGroup } from "../../src/yp-survey/yp-survey-group.js";
import "../../src/yp-survey/yp-survey-group.js";

function surveyGroup(id: number) {
  const group = YpTestHelpers.getGroup();
  group.id = id;
  group.configuration.structuredQuestionsJson = [
    { type: "radios", text: "Details?", uniqueId: "route", required: true,
      radioButtons: [{ text: "No", skipTo: "count]" }, { text: "Yes" }] },
    { type: "textField", text: "Where?", uniqueId: "location", required: true },
    { type: "numberField", text: "How many?", uniqueId: "count", required: true },
    { type: "checkbox", text: "More information", uniqueId: "more" },
  ];
  group.configuration.customThankYouTextNewPosts = "Thanks for responding!";
  return group;
}

const key = "yp-survey-v2-anonymous-721";
const saved = [
  { uniqueId: "route", value: "No" },
  { uniqueId: "count", value: 0 },
  { uniqueId: "more", value: false },
];

async function loadSurvey() {
  const form = await fixture<YpSurveyGroup>(html`<yp-survey-group .surveyGroupId=${721}></yp-survey-group>`);
  await waitUntil(() => !!form.$$("#submitButton"));
  return form;
}

function field(form: YpSurveyGroup, index: number) {
  return form.$$("#structuredQuestionContainer_" + index) as YpStructuredQuestionEdit;
}

describe("Standalone surveys", () => {
  let original: typeof fetch;
  before(async () => {
    YpTestHelpers.getFetchMock().get("/api/groups/721/survey", { surveyGroup: surveyGroup(721) });
    await YpTestHelpers.setupApp();
    original = window.fetch;
  });

  afterEach(() => {
    window.fetch = original;
    sessionStorage.removeItem(key);
    localStorage.removeItem("yp-survey-v2-42-721");
  });

  for (const kind of ["account", "numbered guest", "deactivated guest", "signed out"] as const) {
    it(`verifies a direct survey visit before restoring the ${kind} draft`, async () => {
      const previous = window.appUser;
      window.appUser = new YpAppUser(window.serverApi, true);
      const previousGuest = window.appGlobals.currentAnonymousUser;
      const previousGroup = window.appGlobals.currentAnonymousGroup;
      const storage = kind === "account" ? localStorage : sessionStorage;
      const expected = kind === "signed out" ? "anonymous" : "42";
      const draftKey = `yp-survey-v2-${expected}-721`;
      const group = surveyGroup(721);
      const guest = kind === "numbered guest" || kind === "deactivated guest";
      group.configuration.allowAnonymousUsers = guest;
      let finish!: (response: Response) => void;
      const headers: (string | null)[] = [];
      window.fetch = (url, init) => {
        if (String(url).endsWith("/isloggedin")) return new Promise(resolve => { finish = resolve; });
        if (url === "/api/groups/721/survey") return Promise.resolve(Response.json({ surveyGroup: group }));
        if (url === "/api/pending/groups/721/survey") {
          headers.push(new Headers(init?.headers).get("X-YP-Pending-Owner"));
          return Promise.resolve(new Response("OK"));
        }
        return original(url, init);
      };
      try {
        window.appGlobals.currentAnonymousUser = undefined;
        if (kind === "deactivated guest") {
          window.appUser.hasCompletedInitialLoginCheck = true;
          window.appUser.setLoggedInUser({ id: 42, name: "Ari", profile_data: { isAnonymousUser: true } } as YpUserData);
          window.appGlobals.setAnonymousGroupStatus(undefined);
          expect(window.appUser.user).to.equal(null);
          expect(window.appGlobals.currentAnonymousUser).to.equal(undefined);
        }
        sessionStorage.setItem(key, JSON.stringify([{ uniqueId: "count", value: 27 }]));
        storage.setItem(draftKey, JSON.stringify(saved));
        const form = await fixture<YpSurveyGroup>(html`<yp-survey-group .surveyGroupId=${721}></yp-survey-group>`);
        expect(!!form.$$("#submitButton")).to.equal(false);
        expect(finish).to.be.a("function");
        finish(Response.json(kind === "signed out" ? { notLoggedIn: true } : {
          id: 42, name: "Ari", profile_data: { isAnonymousUser: guest },
        }));
        await waitUntil(() => !!form.$$("#submitButton"));
        expect(field(form, 2).getAnswer()?.value).to.equal(0);
        await form._submit();
        expect(headers).to.eql([expected]);
        expect(storage.getItem(draftKey)).to.equal(null);
        if (kind !== "signed out") expect(JSON.parse(sessionStorage.getItem(key)!)[0].value).to.equal(27);
        expect(form.surveyCompleted).to.equal(true);
        form.remove();
      } finally {
        storage.removeItem(draftKey);
        window.appUser = previous;
        window.appGlobals.currentAnonymousUser = previousGuest;
        window.appGlobals.currentAnonymousGroup = previousGroup;
      }
    });
  }

  it("keeps drafts hidden until a failed session check is retried and confirms signed-out status", async () => {
    const previous = window.appUser;
    const app = window.appUser = new YpAppUser(window.serverApi, true);
    const get = app.serverApi.isloggedin;
    const draft = JSON.stringify(saved);
    const checks = [null, { error: true }, { id: 42 }, { notLoggedIn: true }];
    app.serverApi.isloggedin = async () => checks.shift();
    try {
      sessionStorage.setItem(key, draft);
      const form = await fixture<YpSurveyGroup>(html`<yp-survey-group .surveyGroupId=${721}></yp-survey-group>`);
      for (let i = 0; i < 3; i++) {
        await waitUntil(() => !!form.$$("[role=alert]") || !!form.$$("#submitButton"));
        expect(!!form.$$("#submitButton")).to.equal(false);
        expect(form.structuredAnswers).to.equal(undefined);
        expect(sessionStorage.getItem(key)).to.equal(draft);
        form.$$("md-text-button")!.click();
        await form.updateComplete;
      }
      await waitUntil(() => !!form.$$("#submitButton"));
      expect(field(form, 2).getAnswer()?.value).to.equal(0);
      form.remove();
    } finally {
      app.serverApi.isloggedin = get;
      window.appUser = previous;
    }
  });

  it("completes a survey when the endpoint supplies only a domain ID, name and theme ID", async () => {
    const survey = surveyGroup(721);
    const response = { surveyGroup: {
      id: survey.id, name: survey.name, configuration: survey.configuration, objectives: survey.objectives,
      Community: { id: 8, name: "City", configuration: {}, Domain: { id: 1, name: "Home", theme_id: 5 } },
    } };
    const theme = window.appGlobals.theme;
    const setTheme = theme.setTheme;
    const selected: unknown[] = [];
    theme.setTheme = (id, configuration) => { selected.push([id, configuration]); };
    window.fetch = async (url, options) => {
      if (url === "/api/pending/groups/721/survey" && options?.method === "POST") return new Response("OK");
      return url === "/api/groups/721/survey" ? Response.json(response) : original(url, options);
    };
    try {
      sessionStorage.setItem(key, JSON.stringify(saved));
      const form = await fixture<YpSurveyGroup>(html`<yp-survey-group .surveyGroupId=${721}></yp-survey-group>`);
      await waitUntil(() => !!form.$$("#submitButton, [role=alert]"));
      expect(form.$$("[role=alert]")?.textContent ?? "").to.equal("");
      expect(selected).to.deep.include([1, {}]);
      expect(field(form, 2).getAnswer()?.value).to.equal(0);
      await form._submit();
      expect(form.surveyCompleted).to.equal(true);
    } finally {
      theme.setTheme = setTheme;
    }
  });

  it("requires visible fields, blocks repeated sends and clears only after an explicit acknowledgement", async () => {
    sessionStorage.setItem(key, "{bad JSON");
    const form = await loadSurvey();
    const requests: { finish: (response: Response) => void; init: RequestInit }[] = [];
    window.fetch = (url, init) => {
      if (url !== "/api/pending/groups/721/survey" || init?.method !== "POST") return original(url, init);
      return new Promise(finish => requests.push({ finish, init }));
    };
    await form._submit();
    expect(form.surveySubmitError).to.equal("form.invalid");
    expect(requests).to.have.length(0);
    const radio = field(form, 0).$$("#structuredQuestionRadioGroup_0_0") as HTMLInputElement;
    radio.checked = true;
    radio.dispatchEvent(new Event("change"));
    expect(field(form, 1).hidden).to.equal(true);
    field(form, 1).setAnswer("Do not submit this branch");
    field(form, 2).setAnswer(0);

    const first = form._submit();
    await form._submit();
    expect(requests).to.have.length(1);
    expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(true);
    expect(requests[0].init.redirect).to.equal("error");
    expect(JSON.parse(String(requests[0].init.body))).to.deep.equal({ structuredAnswers: saved });
    requests[0].finish(new Response("<html>sign in</html>"));
    await first;
    await form.updateComplete;
    expect(form.surveyCompleted).to.equal(false);
    expect(form.$$('p[role="alert"]')?.textContent).to.equal(form.t("submissionFailed"));
    expect(JSON.parse(sessionStorage.getItem(key)!)).to.deep.equal(saved);
    expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(false);

    const retry = form._submit();
    requests[1].finish(new Response("OK", { status: 503 }));
    await retry;
    expect(form.surveyCompleted).to.equal(false);
    expect(field(form, 2).getAnswer()?.value).to.equal(0);
    const confirmed = form._submit();
    requests[2].finish(new Response("OK"));
    await confirmed;
    await form.updateComplete;
    expect(form.surveyCompleted).to.equal(true);
    expect(form.$$("#customThankYouTextNewPostsId")?.hidden).to.equal(false);
    expect(sessionStorage.getItem(key)).to.equal(null);
    await form._submit();
    expect(requests).to.have.length(3);
  });

  for (const kind of ["account", "numbered guest", "signed out"] as const) {
    it(`retains the original survey draft on a session mismatch (${kind})`, async () => {
      const previous = window.appUser.user;
      const get = window.serverApi.getSurveyGroup;
      const previousGroup = window.appGlobals.currentAnonymousGroup;
      const group = surveyGroup(721);
      group.configuration.allowAnonymousUsers = kind === "numbered guest";
      window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
      const id = kind === "signed out" ? undefined : 42;
      const storage = kind === "account" ? localStorage : sessionStorage;
      const draftKey = id ? "yp-survey-v2-42-721" : key;
      try {
        window.appUser.user = id ? { id, profile_data: { isAnonymousUser: kind === "numbered guest" } } as YpUserData : undefined;
        storage.setItem(draftKey, JSON.stringify(saved));
        const form = await loadSurvey();
        const requests: [string, string | null][] = [];
        let session = "73";
        window.fetch = async (url, init) => {
          if (init?.method !== "POST") return original(url, init);
          const owner = new Headers(init.headers).get("X-YP-Pending-Owner");
          requests.push([String(url), owner]);
          if (url === "/api/pending/groups/721/survey" && owner !== session) {
            return Response.json({ code: "PENDING_OWNER_MISMATCH" }, { status: 412 });
          }
          return new Response("OK");
        };
        await form._submit();
        expect(form.surveyCompleted).to.equal(false);
        expect(form.surveySubmitError).to.equal("submissionFailed");
        expect(JSON.parse(storage.getItem(draftKey)!)).to.deep.equal(saved);
        expect(field(form, 2).getAnswer()?.value).to.equal(0);
        session = id ? String(id) : "anonymous";
        expect(requests).to.deep.equal([["/api/pending/groups/721/survey", session]]);
        await form._submit();
        expect(form.surveyCompleted).to.equal(true);
        expect(storage.getItem(draftKey)).to.equal(null);
        expect(requests).to.have.length(2);
      } finally {
        window.appUser.user = previous;
        window.serverApi.getSurveyGroup = get;
        window.appGlobals.currentAnonymousGroup = previousGroup;
        storage.removeItem(draftKey);
      }
    });
  }

  it("submits the original question index when an earlier occurrence is skipped or unanswered", async () => {
    const get = window.serverApi.getSurveyGroup;
    const group = surveyGroup(721);
    group.configuration.structuredQuestionsJson = [
      { type: "radios", uniqueId: "route", text: "Route", radioButtons: [
        { text: "Skip", skipTo: "section]" }, { text: "Continue" },
      ] },
      { type: "radios", uniqueId: "place", text: "First", radioButtons: [{ text: "Same" }] },
      { type: "textHeader", uniqueId: "section", text: "Section" },
      { type: "radios", uniqueId: "place", text: "Second", radioButtons: [{ text: "Same" }] },
    ];
    window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
    const submissions: unknown[] = [];
    window.fetch = async (url, init) => {
      if (url !== "/api/pending/groups/721/survey" || init?.method !== "POST") return original(url, init);
      submissions.push(JSON.parse(String(init.body)));
      return new Response("Retry", { status: 503 });
    };
    try {
      const form = await loadSurvey();
      field(form, 3).setAnswer("Same");
      for (const [i, value] of ["Skip", "Continue"].entries()) {
        const radio = field(form, 0).$$("#structuredQuestionRadioGroup_0_" + i) as HTMLInputElement;
        radio.checked = true;
        radio.dispatchEvent(new Event("change"));
        expect(field(form, 1).hidden).to.equal(i === 0);
        await form._submit();
        const expected = [
          { uniqueId: "route", value },
          { uniqueId: "place", questionIndex: 3, value: "Same" },
        ];
        expect(submissions[i]).to.eql({ structuredAnswers: expected });
        expect(JSON.parse(sessionStorage.getItem(key)!)).to.eql(expected);
      }
    } finally {
      window.serverApi.getSurveyGroup = get;
    }
  });

  for (const type of ["textHeader", "textDescription", "textField"] as const) {
    it(`resolves a multipart skip after a ${type} without changing the questions`, async () => {
      const get = window.serverApi.getSurveyGroup;
      const group = surveyGroup(721);
      const questions: YpStructuredQuestionData[] = [
        { type: "radios", uniqueId: "1", text: "Which section?", radioButtons: [
          { text: "Skip", skipTo: "4]" }, { text: "Continue" },
        ] },
        { type: "textField", uniqueId: "2", text: "Skipped field", required: true },
        { type, text: "Section four", ...(type === "textField" ? { uniqueId: "3", required: true } : {}) },
        { type: "textField", uniqueId: "4a", text: "First part" },
        { type: "textField", uniqueId: "4b", text: "Second part" },
      ];
      group.configuration.structuredQuestionsJson = questions;
      const original = structuredClone(questions);
      window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
      try {
        sessionStorage.setItem(key, JSON.stringify([{ uniqueId: "1", value: "Skip" }]));
        const form = await loadSurvey();
        const hidden = () => questions.map((_, i) => field(form, i).hidden);
        const skipped = [false, true, type === "textField", false, false];
        expect(hidden()).to.eql(skipped);
        for (const index of [1, 0]) {
          const radio = field(form, 0).$$("#structuredQuestionRadioGroup_0_" + index) as HTMLInputElement;
          radio.checked = true;
          radio.dispatchEvent(new Event("change"));
          expect(hidden()).to.eql(index ? questions.map(() => false) : skipped);
        }
        expect(questions).to.eql(original);
      } finally {
        window.serverApi.getSurveyGroup = get;
      }
    });
  }

  it("uses mixed-case radio branches for restored and changed answers", async () => {
    const get = window.serverApi.getSurveyGroup;
    const group = surveyGroup(721);
    const fields = group.configuration.structuredQuestionsJson!;
    Object.assign(fields[0], { type: "Radios" });
    Object.assign(fields[3], { type: "checkBox" });
    window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
    try {
      sessionStorage.setItem(key, JSON.stringify(saved));
      const form = await loadSurvey();
      expect(field(form, 1).hidden).to.equal(true);
      field(form, 1).setAnswer("Old branch");
      form._serializeAnswers();
      expect(form.structuredAnswers).to.deep.equal(saved);
      const select = (index: number) => {
        const radio = field(form, 0).$$("#structuredQuestionRadioGroup_0_" + index) as HTMLInputElement;
        radio.checked = true;
        radio.dispatchEvent(new Event("change"));
      };
      select(1);
      expect(field(form, 1).hidden).to.equal(false);
      select(0);
      expect(field(form, 1).hidden).to.equal(true);
      form._serializeAnswers();
      expect(form.structuredAnswers).to.deep.equal(saved);
    } finally {
      window.serverApi.getSurveyGroup = get;
    }
  });

  it("restores branching from a draft, reopens it and isolates the account on login", async () => {
    sessionStorage.setItem(key, JSON.stringify([...saved, null, { uniqueId: "obsolete", value: "old" }]));
    const form = await loadSurvey();
    expect(form.structuredAnswers).to.deep.equal(saved);
    expect(field(form, 1).hidden).to.equal(true);
    const radio = field(form, 0).$$("#structuredQuestionRadioGroup_0_1") as HTMLInputElement;
    radio.checked = true;
    radio.dispatchEvent(new Event("change"));
    expect(field(form, 1).hidden).to.equal(false);
    await form._submit();
    expect(form.surveySubmitError).to.equal("form.invalid");
    const previous = window.appUser.user;
    const oldField = field(form, 0);
    try {
      window.appUser.user = { id: 42 } as YpUserData;
      form.fireGlobal("yp-logged-in", window.appUser.user);
      await waitUntil(() => !!field(form, 0) && field(form, 0) !== oldField);
      expect(field(form, 0).getAnswer()).to.equal(undefined);
      expect(field(form, 2).getAnswer()?.value).to.equal("");
      expect(form.surveySubmitError).to.equal(undefined);
      expect(form.surveyCompleted).to.equal(false);
    } finally {
      window.appUser.user = previous;
    }
  });

  it("restores only string arrays on multi-select questions and keeps cleared selections empty", async () => {
    const { getSurveyGroup, postSurvey } = window.serverApi;
    const group = surveyGroup(721);
    group.configuration.structuredQuestionsJson!.push({
      type: "checkboxes", uniqueId: "choices", text: "Choose", checkboxes: [{ text: "A" }],
    });
    window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
    const submitted: unknown[] = [];
    window.serverApi.postSurvey = async (_, body) => { submitted.push(body); return false; };
    try {
      sessionStorage.setItem(key, JSON.stringify([
        ...saved, { uniqueId: "location", value: ["unexpected"] },
        { uniqueId: "choices", value: ["A", 2] },
      ]));
      const form = await loadSurvey();
      expect(form.initiallyLoadedAnswers).to.eql(saved);
      const choices = field(form, 4);
      choices.setAnswer(["A"]);
      choices.setAnswer([]);
      await form._submit();
      expect(submitted).to.eql([{ structuredAnswers: saved }]);
      expect(JSON.parse(sessionStorage.getItem(key)!)).to.eql([...saved, { uniqueId: "choices", value: [] }]);
    } finally {
      window.serverApi.getSurveyGroup = getSurveyGroup;
      window.serverApi.postSurvey = postSurvey;
    }
  });

  for (const signedIn of [false, true]) {
    it(`preserves checkbox boundaries in ${signedIn ? "local" : "session"} drafts and submits the API string`, async () => {
      const { getSurveyGroup, postSurvey } = window.serverApi;
      const previous = window.appUser.user;
      const storage = signedIn ? localStorage : sessionStorage;
      const draftKey = signedIn ? "yp-survey-v2-42-721" : key;
      const group = surveyGroup(721);
      group.configuration.structuredQuestionsJson = [{
        uniqueId: "selection", type: "checkboxes", text: "Choose",
        checkboxes: [{ text: "A,B" }, { text: "A" }, { text: "B" }],
      }];
      const submitted: unknown[] = [];
      window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
      window.serverApi.postSurvey = async (_, body) => { submitted.push(body); return false; };
      const boxes = (form: YpSurveyGroup) =>
        Array.from(field(form, 0).renderRoot.querySelectorAll<HTMLInputElement>("md-checkbox"));
      try {
        window.appUser.user = signedIn ? { id: 42 } as YpUserData : undefined;
        const form = await loadSurvey();
        for (const box of boxes(form).slice(1)) {
          box.checked = true;
          box.dispatchEvent(new Event("change"));
        }
        form.remove(); // Flush before the debounce expires.
        const restored = await loadSurvey();
        expect(boxes(restored).map(box => box.checked)).to.eql([false, true, true]);
        const draft = [{ uniqueId: "selection", value: ["A", "B"] }];
        expect(JSON.parse(storage.getItem(draftKey)!)).to.eql(draft);
        await restored._submit();
        expect(submitted).to.eql([{ structuredAnswers: [{ uniqueId: "selection", value: "A,B" }] }]);
        expect(JSON.parse(storage.getItem(draftKey)!)).to.eql(draft);
        restored.remove();
        // Existing flattened drafts still use the longest known label.
        storage.setItem(draftKey, JSON.stringify([{ uniqueId: "selection", value: "A,B" }]));
        const legacy = await loadSurvey();
        expect(boxes(legacy).map(box => box.checked)).to.eql([true, false, false]);
        legacy._saveState();
        expect(JSON.parse(storage.getItem(draftKey)!)).to.eql([{ uniqueId: "selection", value: ["A,B"] }]);
      } finally {
        window.appUser.user = previous;
        window.serverApi.getSurveyGroup = getSurveyGroup;
        window.serverApi.postSurvey = postSurvey;
      }
    });

    it(`keeps passwords out of ${signedIn ? "local" : "session"} drafts when questions share IDs`, async () => {
      const { getSurveyGroup, postSurvey } = window.serverApi;
      const previous = window.appUser.user;
      const storage = signedIn ? localStorage : sessionStorage;
      const draftKey = signedIn ? "yp-survey-v2-42-721" : key;
      const group = surveyGroup(721);
      group.configuration.structuredQuestionsJson = [
        { uniqueId: "shared", type: "textField", text: "Code", subType: "password" },
        { uniqueId: "shared", type: "textField", text: "Town" },
        { uniqueId: "other", type: "textField", text: "Street" },
        { uniqueId: "other", type: "checkboxes", text: "Access",
          checkboxes: [{ text: "Code", isSpecify: true, subType: "password" }] },
        { uniqueId: "safe", type: "textField", text: "Comment" },
      ];
      const submitted: unknown[] = [];
      window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
      window.serverApi.postSurvey = async (_, body) => { submitted.push(body.structuredAnswers); return false; };
      try {
        window.appUser.user = signedIn ? { id: 42 } as YpUserData : undefined;
        const safe = { uniqueId: "safe", value: "Unrelated" };
        storage.setItem(draftKey, JSON.stringify([
          { uniqueId: "shared", value: "old-secret" }, { uniqueId: "shared", value: "Old town" },
          { uniqueId: "other", value: ["Code:old-secret"] }, safe,
        ]));
        const form = await loadSurvey();
        expect(JSON.parse(storage.getItem(draftKey)!)).to.eql([safe]);
        expect(field(form, 0).getAnswer()?.value).to.equal("");
        expect(field(form, 1).getAnswer()?.value).to.equal("");
        field(form, 0).setAnswer("new-secret");
        field(form, 1).setAnswer("Reykjavik");
        field(form, 2).setAnswer("Main street");
        field(form, 3).setAnswer(["Code:detail-secret"]);
        await form._submit();
        expect(submitted).to.eql([[
          { uniqueId: "shared", questionIndex: 0, value: "new-secret" },
          { uniqueId: "shared", questionIndex: 1, value: "Reykjavik" },
          { uniqueId: "other", questionIndex: 2, value: "Main street" },
          { uniqueId: "other", questionIndex: 3, value: "Code:detail-secret" }, safe,
        ]]);
        const raw = storage.getItem(draftKey)!;
        expect(raw).not.to.contain("secret");
        expect(JSON.parse(raw).map((entry: YpStructuredAnswer) => entry.value)).to.eql(["Reykjavik", "Main street", "Unrelated"]);
        form.remove();
        const restored = await loadSurvey();
        expect(field(restored, 0).getAnswer()?.value).to.equal("");
        expect(field(restored, 1).getAnswer()?.value).to.equal("Reykjavik");
        expect(field(restored, 2).getAnswer()?.value).to.equal("Main street");
        expect(field(restored, 3).getAnswer()).to.equal(undefined);
        expect(field(restored, 4).getAnswer()).to.eql(safe);
      } finally {
        window.appUser.user = previous;
        window.serverApi.getSurveyGroup = getSurveyGroup;
        window.serverApi.postSurvey = postSurvey;
      }
    });

    it(`excludes password details from ${signedIn ? "local" : "session"} storage without removing them from submission`, async () => {
      const { getSurveyGroup, postSurvey } = window.serverApi;
      const previous = window.appUser.user;
      const storage = signedIn ? localStorage : sessionStorage;
      const draftKey = signedIn ? "yp-survey-v2-42-721" : key;
      const group = surveyGroup(721);
      group.configuration.structuredQuestionsJson!.push({
        uniqueId: "access", text: "Access", type: "checkboxes",
        checkboxes: [{ text: "Enter code", isSpecify: true, subType: "password" }],
      });
      const submitted: unknown[] = [];
      window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
      window.serverApi.postSurvey = async (_, body) => { submitted.push(body.structuredAnswers); return false; };
      try {
        window.appUser.user = signedIn ? { id: 42 } as YpUserData : undefined;
        storage.setItem(draftKey, JSON.stringify([...saved, { uniqueId: "access", value: "Enter code:old-secret" },
          { uniqueId: "access", value: ["Enter code:old-secret-array"] }]));
        const form = await loadSurvey();
        const editor = field(form, 4);
        const box = editor.$$("md-checkbox") as HTMLInputElement;
        const detail = editor.$$(".specifyInput") as HTMLInputElement;
        expect(detail.type).to.equal("password");
        expect(detail.value).to.equal("");
        expect(box.checked).to.equal(false);
        expect(JSON.parse(storage.getItem(draftKey)!)).to.eql(saved);
        box.checked = true;
        box.dispatchEvent(new Event("change"));
        detail.value = "new-secret";
        detail.dispatchEvent(new InputEvent("input"));
        form._saveState();
        expect(JSON.parse(storage.getItem(draftKey)!)).to.eql(saved);
        await form._submit();
        expect(submitted).to.eql([[...saved, { uniqueId: "access", value: "Enter code:new-secret" }]]);
        expect(JSON.parse(storage.getItem(draftKey)!)).to.eql(saved);
        form.remove();
        const reopened = await loadSurvey();
        expect(field(reopened, 4).getAnswer()).to.equal(undefined);
        expect(reopened.structuredAnswers).to.eql(saved);
      } finally {
        window.appUser.user = previous;
        window.serverApi.getSurveyGroup = getSurveyGroup;
        window.serverApi.postSurvey = postSurvey;
      }
    });
  }

  for (const signedIn of [true, false]) {
    it(`flushes the outgoing ${signedIn ? "account" : "anonymous"} draft before a group change`, async () => {
      const previous = window.appUser.user;
      const get = window.serverApi.getSurveyGroup;
      const account = { id: 42 } as YpUserData;
      const storage = signedIn ? localStorage : sessionStorage;
      const originalKey = signedIn ? "yp-survey-v2-42-721" : key;
      const incomingKey = "yp-survey-v2-42-722";
      const incoming = JSON.stringify([{ uniqueId: "location", value: "Next survey" }]);
      window.serverApi.getSurveyGroup = async id => {
        const group = surveyGroup(id);
        group.configuration.structuredQuestionsJson!.push({
          uniqueId: "private", type: "textField", subType: "password", text: "Secret",
        });
        return { surveyGroup: group };
      };
      try {
        localStorage.setItem(incomingKey, incoming);
        window.appUser.user = signedIn ? account : undefined;
        const form = await loadSurvey();
        for (const [index, value] of [[1, "West gate"], [4, "sensitive"]] as const) {
          const control = field(form, index).$$("#structuredQuestion_" + index) as HTMLInputElement;
          control.value = value;
          control.dispatchEvent(new InputEvent("input"));
        }
        expect(storage.getItem(originalKey)).to.equal(null);
        window.appUser.user = account;
        form.surveyGroupId = 722;
        await waitUntil(() => form.surveyGroup?.id === 722 && !!field(form, 1));
        expect(field(form, 1).getAnswer()?.value).to.equal("Next survey");
        expect(localStorage.getItem(incomingKey)).to.equal(incoming);
        const entries = JSON.parse(storage.getItem(originalKey) ?? "[]");
        expect(entries).to.deep.include({ uniqueId: "location", value: "West gate" });
        expect(JSON.stringify(entries)).not.to.include("sensitive");
        if (!signedIn) expect(localStorage.getItem("yp-survey-v2-42-721")).to.equal(null);
        window.appUser.user = signedIn ? account : undefined;
        form.surveyGroupId = 721;
        await waitUntil(() => form.surveyGroup?.id === 721 && !!field(form, 1));
        expect(field(form, 1).getAnswer()?.value).to.equal("West gate");
        expect(field(form, 4).getAnswer()?.value).to.equal("");
      } finally {
        window.serverApi.getSurveyGroup = get;
        window.appUser.user = previous;
        localStorage.removeItem(incomingKey);
      }
    });
  }

  it("keeps a numbered anonymous user's answers in this tab across account changes", async () => {
    const previous = window.appUser.user;
    const draftKey = "yp-survey-v2-42-721";
    const account = { id: 42, profile_data: { isAnonymousUser: true } } as YpUserData;
    const previousGroup = window.appGlobals.currentAnonymousGroup;
    const previousAnonymous = window.appGlobals.currentAnonymousUser;
    const get = window.serverApi.getSurveyGroup;
    const group = surveyGroup(721);
    group.configuration.allowAnonymousUsers = true;
    window.serverApi.getSurveyGroup = async () => ({ surveyGroup: group });
    const regular = JSON.stringify([{ uniqueId: "location", value: "Account answer" }]);
    try {
      localStorage.setItem(draftKey, regular);
      window.appUser.user = undefined;
      window.appGlobals.currentAnonymousUser = account;
      const form = await loadSurvey();
      expect(window.appUser.user).to.equal(account);
      expect(field(form, 1).getAnswer()?.value).to.equal("");
      const detail = field(form, 1).$$("#structuredQuestion_1") as HTMLInputElement;
      detail.value = "Tab answer";
      detail.dispatchEvent(new InputEvent("input"));
      // Change the same profile before the editor's debounce timer has run.
      account.profile_data!.isAnonymousUser = false;
      form.fireGlobal("yp-logged-in", account);
      await waitUntil(() => field(form, 1)?.getAnswer()?.value === "Account answer");
      expect(localStorage.getItem(draftKey)).to.equal(regular);
      expect(JSON.parse(sessionStorage.getItem(draftKey)!)).to.deep.include({
        uniqueId: "location", value: "Tab answer",
      });
      expect(sessionStorage.getItem(key)).to.equal(null);

      const parent = form.parentElement!;
      form.remove();
      account.profile_data!.isAnonymousUser = true;
      parent.append(form);
      await waitUntil(() => field(form, 1)?.getAnswer()?.value === "Tab answer");
      form._saveState();
      expect(localStorage.getItem(draftKey)).to.equal(regular);
      form.remove();
    } finally {
      window.appUser.user = previous;
      window.appGlobals.currentAnonymousGroup = previousGroup;
      window.appGlobals.currentAnonymousUser = previousAnonymous;
      window.serverApi.getSurveyGroup = get;
      sessionStorage.removeItem(draftKey);
    }
  });

  it("ignores superseded requests and offers a retry when a group is missing", async () => {
    const originalGet = window.serverApi.getSurveyGroup;
    const gets: { resolve: (result: unknown) => void; signal?: AbortSignal }[] = [];
    window.serverApi.getSurveyGroup = (_id, signal) =>
      new Promise(resolve => gets.push({ resolve, signal }));
    try {
      const form = await fixture<YpSurveyGroup>(html`<yp-survey-group .surveyGroupId=${720}></yp-survey-group>`);
      await waitUntil(() => gets.length === 1);
      form.surveyGroupId = 721;
      await waitUntil(() => gets.length === 2);
      expect(gets[0].signal?.aborted).to.equal(true);
      gets[1].resolve({ error: "notFound" });
      await waitUntil(() => !!form.$$("md-text-button"));
      form.$$("md-text-button")!.click();
      await waitUntil(() => gets.length === 3);
      gets[2].resolve({ surveyGroup: surveyGroup(721) });
      await waitUntil(() => !!form.$$("#submitButton"));
      gets[0].resolve({ surveyGroup: surveyGroup(720) });
      await Promise.resolve();
      expect(form.surveyGroup?.id).to.equal(721);
      form.remove();
      expect(gets[2].signal?.aborted).to.equal(true);
    } finally {
      window.serverApi.getSurveyGroup = originalGet;
    }
  });

  for (const result of ["confirmed", "failed", "replaced element"] as const) {
    it(`follows the original submission when returning to the same survey draft (${result})`, async () => {
      const { getSurveyGroup, postSurvey } = window.serverApi;
      const confirmations: Array<(success: boolean) => void> = [];
      window.serverApi.getSurveyGroup = async id => ({ surveyGroup: surveyGroup(id) });
      window.serverApi.postSurvey = () => new Promise<boolean>(resolve => confirmations.push(resolve));
      try {
        sessionStorage.setItem(key, JSON.stringify(saved));
        let form = await loadSurvey();
        const first = form._submit();
        if (result === "replaced element") {
          form.remove();
          form = await loadSurvey();
        } else {
          form.surveyGroupId = 722;
          await waitUntil(() => form.surveyGroup?.id === 722 && !!form.$$("#submitButton"));
          expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(false);
          form.surveyGroupId = 721;
          await waitUntil(() => form.surveyGroup?.id === 721 && !!form.$$("#submitButton"));
        }
        expect(field(form, 2).getAnswer()?.value).to.equal(0);
        expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(true);
        expect(form.$$("#surveyContainer")!.inert).to.equal(true);
        void form._submit();
        expect(confirmations).to.have.length(1);
        confirmations[0](result !== "failed");
        await first;
        await form.updateComplete;
        if (result === "failed") {
          expect(form.surveySubmitError).to.equal("submissionFailed");
          expect(JSON.parse(sessionStorage.getItem(key)!)).to.eql(saved);
          expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(false);
          const retry = form._submit();
          expect(confirmations).to.have.length(2);
          confirmations[1](true);
          await retry;
        }
        expect(form.surveyCompleted).to.equal(true);
        expect(sessionStorage.getItem(key)).to.equal(null);
      } finally {
        confirmations.forEach(finish => finish(false));
        Object.assign(window.serverApi, { getSurveyGroup, postSurvey });
      }
    });
  }

  it("keeps a newer submission active when the same survey has a different draft", async () => {
    const { getSurveyGroup, postSurvey } = window.serverApi;
    const confirmations: Array<(success: boolean) => void> = [];
    window.serverApi.getSurveyGroup = async id => ({ surveyGroup: surveyGroup(id) });
    window.serverApi.postSurvey = () => new Promise<boolean>(resolve => confirmations.push(resolve));
    try {
      sessionStorage.setItem(key, JSON.stringify(saved));
      const form = await loadSurvey();
      const first = form._submit();
      form.surveyGroupId = 722;
      await waitUntil(() => form.surveyGroup?.id === 722);
      const next = [saved[0], { uniqueId: "count", value: 12 }, saved[2]];
      sessionStorage.setItem(key, JSON.stringify(next));
      form.surveyGroupId = 721;
      await waitUntil(() => form.surveyGroup?.id === 721 && !!form.$$("#submitButton"));
      expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(false);
      const second = form._submit();
      expect(confirmations).to.have.length(2);
      confirmations[0](true);
      await first;
      await form.updateComplete;
      expect(form.surveyCompleted).to.equal(false);
      expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(true);
      expect(field(form, 2).getAnswer()?.value).to.equal(12);
      expect(JSON.parse(sessionStorage.getItem(key)!).answers).to.eql(next);
      confirmations[1](true);
      await second;
      expect(form.surveyCompleted).to.equal(true);
      expect(sessionStorage.getItem(key)).to.equal(null);
    } finally {
      confirmations.forEach(finish => finish(false));
      Object.assign(window.serverApi, { getSurveyGroup, postSurvey });
    }
  });

  it("restores a tagged draft without an active request and never submits it automatically", async () => {
    sessionStorage.setItem(key, JSON.stringify({ revision: "interrupted", answers: saved }));
    const form = await loadSurvey();
    expect(form.initiallyLoadedAnswers).to.eql(saved);
    expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(false);
    expect(field(form, 2).getAnswer()?.value).to.equal(0);
  });

  it("does not attach a pending submission to another account or a fresh copy of the same answers", async () => {
    const previous = window.appUser.user;
    const post = window.serverApi.postSurvey;
    const accountKey = "yp-survey-v2-42-721";
    let finish!: (success: boolean) => void;
    window.serverApi.postSurvey = () => new Promise(resolve => { finish = resolve; });
    try {
      sessionStorage.setItem(key, JSON.stringify(saved));
      const form = await loadSurvey();
      const first = form._submit();
      // Even the same revision in a different owner's storage is independent.
      localStorage.setItem(accountKey, sessionStorage.getItem(key)!);
      const original = field(form, 0);
      window.appUser.user = { id: 42 } as YpUserData;
      form.fireGlobal("yp-logged-in", window.appUser.user);
      await waitUntil(() => !!field(form, 0) && field(form, 0) !== original);
      expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(false);
      const other = field(form, 0);
      sessionStorage.setItem(key, JSON.stringify(saved));
      window.appUser.user = previous;
      form.fireGlobal("yp-logged-in", previous);
      await waitUntil(() => !!field(form, 0) && field(form, 0) !== other);
      expect((form.$$("#submitButton") as HTMLButtonElement).disabled).to.equal(false);
      finish(true);
      await first;
      expect(form.surveyCompleted).to.equal(false);
      expect(sessionStorage.getItem(key)).to.equal(JSON.stringify(saved));
    } finally {
      finish?.(false);
      window.serverApi.postSurvey = post;
      window.appUser.user = previous;
    }
  });

  it("retains a newer draft when a slow confirmation arrives for a previous survey", async () => {
    sessionStorage.setItem(key, JSON.stringify(saved));
    const form = await loadSurvey();
    let finish!: (response: Response) => void;
    window.fetch = (url, init) => init?.method === "POST" && url === "/api/pending/groups/721/survey"
      ? new Promise(resolve => { finish = resolve; })
      : original(url, init);
    const submitting = form._submit();
    sessionStorage.setItem(key, "[]");
    form.surveyGroupId = undefined;
    await form.updateComplete;
    finish(new Response("OK"));
    await submitting;
    expect(form.surveyCompleted).to.equal(false);
    expect(sessionStorage.getItem(key)).to.equal("[]");
  });
});
