import { expect, fixture, fixtureCleanup, html, waitUntil } from "@open-wc/testing/pure";
import { YpBaseElement } from "../../src/common/yp-base-element.js";
import { AcNotificationList } from "../../src/ac-notifications/ac-notification-list.js";
import { YpPostEdit } from "../../src/yp-post/yp-post-edit.js";
import { YpServerApi } from "../../src/common/YpServerApi.js";
import { YpCache } from "../../src/yp-app/YpCache.js";
import { YpAppUser } from "../../src/yp-app/YpAppUser.js";
import { groupVoteLockName, YpOffline } from "../../src/yp-app/YpOffline.js";
import type { YpForm } from "../../src/common/yp-form.js";
import type { YpPostActions } from "../../src/yp-post/yp-post-actions.js";
import type { YpPointActions } from "../../src/yp-point/yp-point-actions.js";
import "../../src/common/yp-form.js";
import "../../src/yp-post/yp-post-actions.js";
import "../../src/yp-point/yp-point-actions.js";
import "../../src/yp-app/yp-pending-submissions.js";

const realFetch = window.fetch;
const account = 321;
const offline = new YpOffline();
offline.showToast = () => {};
const setOnline = (value: boolean) =>
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
const user = (id = account) => ({ id, Endorsements: [], PointQualities: [] }) as unknown as YpUserData;

function idea(id = 43) {
  return {
    id, name: "Safer crossing", group_id: 8,
    Group: { id: 8, configuration: { canVote: true, hideVoteCountUntilVoteCompleted: true } },
    counter_endorsements_up: 4, counter_endorsements_down: 1, counter_points: 0,
  } as YpPostData;
}

function vote(postId = 43, value = 1) {
  return { endorsement: { id: 66, post_id: postId, value, user_id: account } };
}

async function actions(post = idea()) {
  const el = await fixture<YpPostActions>(html`<yp-post-actions .post=${post}></yp-post-actions>`);
  await el.updateComplete;
  return el;
}

const pending: YpPendingAction = {
  kind: "vote", method: "POST", targetId: 43,
  body: JSON.stringify({ post_id: 43, value: 1 }), summary: "Safer crossing",
};

function clearPending() {
  for (const key of Object.keys(localStorage)) {
    if (/^yp-pending-v2-(321|322)-/.test(key) || key === "yp-send-later-test") localStorage.removeItem(key);
  }
}

beforeEach(() => {
  clearPending();
  setOnline(true);
  window.appGlobals = {
    locale: "en", offline, theme: {}, i18nTranslation: { t: (key: string) => key },
    activity() {},
  } as unknown as typeof window.appGlobals;
  window.serverApi = new YpServerApi();
  window.appUser = Object.assign(Object.create(YpAppUser.prototype), {
    user: user(), endorsementPostsIndex: {}, pointQualitiesIndex: {},
    ratingPostsIndex: {}, groupCurrentVoteCountIndex: {},
    loggedIn() { return !!this.user; },
    getBrowserFingerprintData: async () => ({ testId: "abc" }),
  });
});

afterEach(() => {
  fixtureCleanup();
  window.fetch = realFetch;
  Reflect.deleteProperty(navigator, "onLine");
  Reflect.deleteProperty(navigator, "locks");
  clearPending();
});

describe("failed writes", () => {
  it("reports voting closed without confirming a selection when the group changes during a write", async () => {
    const post = idea();
    const el = await actions(post);
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
    const writes: string[] = [];
    window.fetch = async url => {
      writes.push(String(url));
      return Response.json({ code: "GROUP_VOTING_CLOSED", isError: true }, { status: 409 });
    };
    await el.generateEndorsement(-1);
    await el.updateComplete;
    expect(writes).to.eql(["/api/pending/posts/43/endorse"]);
    expect(el.shadowRoot!.querySelector('[role="status"]')!.textContent).to.contain("votingDisabled");
    expect(el.isOpposed).to.equal(false);
    expect(post.counter_endorsements_down).to.equal(1);
    expect(window.appUser.endorsementPostsIndex[43]).not.to.exist;
  });

  it("requires the rating endpoint's direct plain-text acknowledgement before confirming deletion", async () => {
    const redirected = new Response("OK");
    Object.defineProperty(redirected, "redirected", { value: true });
    const sent: RequestInit[] = [];
    const invalid = [
      new Response("<html>Sign in</html>"), redirected, Response.json(true), new Response(null, { status: 204 }),
      new Response("OK", { status: 503 }), new Response("OK", { headers: { "Content-Type": "text/html" } }),
    ];
    for (const reply of invalid) {
      window.fetch = async (_, init) => { sent.push(init!); return reply; };
      expect(await window.serverApi.deleteRating(43, 0)).to.equal(false);
    }
    window.fetch = async (_, init) => { sent.push(init!); return new Response("OK"); };
    expect(await window.serverApi.deleteRating(43, 0)).to.equal(true);
    expect(sent.every(init => init.method === "DELETE" && init.redirect === "error")).to.equal(true);
    setOnline(false);
    expect(await window.serverApi.deleteRating(43, 0)).to.equal(false);
    expect(sent).to.have.length(invalid.length + 1);
  });

  it("keeps a persisted idea cover on failed deletion", async () => {
    const editor = new YpPostEdit();
    editor.post = { ...idea(), cover_media_type: "image", PostHeaderImages: [{ id: 20 }] } as YpPostData;
    window.fetch = async () => new Response(null, { status: 503 });
    await editor._deleteCoverImage();
    expect(editor._currentHeaderImageId).to.equal(20);
    expect(editor.deletingHeaderImage).to.equal(false);
    window.fetch = async () => { throw new TypeError("connection lost"); };
    await editor._deleteCoverImage();
    expect(editor._currentHeaderImageId).to.equal(20);
    window.fetch = async () => Response.json({ message: "Image removed from collection" });
    await editor._deleteCoverImage();
    expect(editor._currentHeaderImageId).to.equal(undefined);
  });

  it("keeps unread counts on failure and applies only confirmed notification IDs", async () => {
    const list = new AcNotificationList();
    list.notifications = [1, 2].map(id => ({ id, viewed: false } as AcNotificationData));
    list.unViewedCount = 2;
    const selected = { viewedIds: [1] };
    window.fetch = async () => new Response(null, { status: 503 });
    await list._reallyMarkAllAsViewed();
    expect(list.unViewedCount).to.equal(2);
    window.fetch = async () => { throw new TypeError("connection lost"); };
    await list._setAsViewed(selected);
    await list._reallyMarkAllAsViewed();
    expect(list.notifications.map(item => item.viewed)).to.eql([false, false]);
    expect(list.unViewedCount).to.equal(2);
    window.fetch = async () => Response.json({ ...selected, unViewedCount: 1 });
    await list._setAsViewed(selected);
    expect(list.notifications.map(item => item.viewed)).to.eql([true, false]);
    expect(list.unViewedCount).to.equal(1);
    window.fetch = async () => new Response("OK");
    await list._reallyMarkAllAsViewed();
    expect(list.unViewedCount).to.equal(0);
    expect(list.notifications.every(item => item.viewed)).to.equal(true);
  });

  it("reports a failed language preference write without undoing the local choice", async () => {
    const notices: string[] = [];
    window.appUser.serverApi = window.serverApi;
    window.appUser.showToast = text => { notices.push(text); };
    window.appGlobals.locale = "fr";
    window.fetch = async () => { throw new TypeError("connection lost"); };
    await window.appUser.setLocale("fr");
    expect(window.appGlobals.locale).to.equal("fr");
    expect(notices).to.have.length(1);
    window.fetch = async () => new Response("OK");
    await window.appUser.setLocale("fr");
    expect(notices).to.have.length(1);
  });

  it("rejects offline and failed transports even for silent writes, without queuing them", async () => {
    const failed = new TypeError("connection lost");
    let requests = 0;
    window.fetch = async () => { requests++; throw failed; };
    for (const method of ["POST", "patch", "PUT", "DELETE"]) {
      const send = () => window.serverApi.submitForm("/private", method, {}, "sensitive");
      setOnline(false);
      const before = requests;
      expect(await send().catch(error => error.message)).to.equal("offline");
      expect(requests).to.equal(before);
      setOnline(true);
      expect(await send().catch(error => error)).to.equal(failed);
    }
    expect(offline.pending()).to.be.empty;
    expect(await window.serverApi.isloggedin()).to.equal(null);
  });
});

describe("votes started before signing in", () => {
  const writes: Array<{ method: string; postId: number; value: number }> = [];

  beforeEach(async () => {
    writes.length = 0;
    window.fetch = async (_, init) => {
      const { post_id, value } = JSON.parse(String(init?.body));
      writes.push({ method: init!.method!, postId: post_id, value });
      return Response.json(vote(post_id, value));
    };
    const app = window.appUser;
    app.openUserlogin = () => {};
    app.user = null;
    const original = await actions();
    await original.generateEndorsement(-1);
    original.remove();
    app.user = user();
  });

  it("sends once on the current controls if the list changes during fingerprint lookup", async () => {
    const app = window.appUser;
    let finish!: () => void;
    app.getBrowserFingerprintData = () => new Promise(resolve => {
      finish = () => resolve({ endorsementBaseId: "test" });
    });
    const first = await actions();
    app._checkLoginForParameters();
    first.remove();
    const other = await actions(idea(44));
    const second = await actions();
    const duplicate = await actions();
    finish();
    await waitUntil(() => second.isOpposed && duplicate.isOpposed);
    expect(writes).to.eql([{ method: "POST", postId: 43, value: -1 }]);
    expect(app.loginForEndorseParams).to.be.null;
    expect(other.isOpposed).to.be.false;
    expect(first.isOpposed).to.be.false;
  });

  for (const change of ["existing vote", "disabled", "hidden downvote", "at limit", "moved", "account"]) {
    it(`does not send for a changed target or user state (${change})`, async () => {
      const app = window.appUser;
      const post = idea();
      app._checkLoginForParameters();
      if (change === "existing vote") app.endorsementPostsIndex[43] = vote(43, -1).endorsement;
      if (change === "disabled") post.Group.configuration.canVote = false;
      if (change === "hidden downvote") post.Group.configuration.hideDownVoteForPost = true;
      if (change === "at limit") {
        post.Group.configuration.maxNumberOfGroupVotes = 1;
        app.groupCurrentVoteCountIndex[8] = 1;
      }
      if (change === "moved") post.group_id = post.Group.id = 9;
      if (change === "account") app.user = user(account + 1);
      const replacement = await actions(post);
      expect(app.loginForEndorseParams).to.be.null;
      expect(replacement.isOpposed).to.equal(change === "existing vote");
      expect(writes).to.be.empty;
    });
  }

  for (const when of ["before", "after"]) {
    it(`cancels on navigation ${when} verification even if the voter returns to the route`, async () => {
      const app = window.appUser;
      const route = location.href;
      if (when === "after") app._checkLoginForParameters();
      try {
        history.replaceState({}, "", "/group/2");
        window.dispatchEvent(new CustomEvent("location-changed"));
      } finally {
        history.replaceState({}, "", route);
      }
      if (when === "before") app._checkLoginForParameters();
      await actions();
      expect(app.loginForEndorseParams).to.be.null;
      expect(writes).to.be.empty;
    });
  }
});

describe("confirmed votes", () => {
  function currentGroupVotes(limit: number) {
    window.serverApi.isloggedin = async () => window.appUser.user!;
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true, maxNumberOfGroupVotes: limit });
  }

  it("reports a server-side limit without counting an online vote or clearing an idea", async () => {
    currentGroupVotes(1);
    const card = await actions();
    const writes: string[] = [];
    window.fetch = async url => {
      writes.push(String(url));
      return Response.json({ code: "GROUP_VOTE_LIMIT", isError: true }, { status: 409 });
    };
    await card.generateEndorsement(1);
    expect(card.isEndorsed).to.be.false;
    expect(card.post.counter_endorsements_up).to.equal(4);
    expect(card.shadowRoot!.querySelector('[role="status"]')!.textContent).to.contain("pendingLimit");

    const editor = new YpPostEdit();
    const form = await fixture<YpForm>(html`
      <yp-form><form action="/posts/8" method="POST"><input name="name" value="Keep" /></form></yp-form>
    `);
    form.addEventListener("yp-form-error", event => editor._formError(event as CustomEvent));
    expect(await form.submit(undefined, account)).to.be.false;
    expect(editor.validationErrorMessage).to.equal("pendingIdeaLimit");
    expect(form.querySelector("input")!.value).to.equal("Keep");
    expect(writes).to.eql(["/api/pending/posts/43/endorse", "/api/pending/posts/8"]);
  });

  it("keeps totals private and permits retry after 503, a network error and an unexpected response", async () => {
    const el = await actions();
    const up = el.shadowRoot!.querySelector<HTMLElement>(".up-vote-icon")!;
    const responses = [new Response(null, { status: 503 }), new Error("network"),
      Response.json(vote(999)), Response.json(vote())];
    let requests = 0;
    window.fetch = async () => {
      requests++;
      const result = responses.shift()!;
      if (result instanceof Error) throw result;
      return result;
    };
    for (let i = 1; i <= 3; i++) {
      up.click();
      up.click();
      await waitUntil(() => !el.votingStateDisabled, "vote stayed disabled");
      await el.updateComplete;
      expect(requests).to.equal(i);
      expect(el.post.counter_endorsements_up).to.equal(4);
      expect(el.hideVoteCount).to.be.true;
      expect(up.hasAttribute("selected")).to.be.false;
      expect(el.shadowRoot!.querySelector('[role="status"]')!.textContent).to.contain("voteFailed");
    }
    up.click();
    await waitUntil(() => el.isEndorsed);
    expect(requests).to.equal(4);
    expect(el.post.counter_endorsements_up).to.equal(5);
    expect(el.hideVoteCount).to.be.false;
    expect(up.hasAttribute("selected")).to.be.true;
    expect(window.appUser.endorsementPostsIndex[43].value).to.equal(1);
  });

  it("treats a text zero as unlimited and still enforces a positive text limit", async () => {
    const first = idea(), second = idea(44);
    first.Group.configuration.maxNumberOfGroupVotes = "0";
    second.Group.configuration.maxNumberOfGroupVotes = "0";
    const original = window.appDialogs;
    const messages: string[] = [];
    window.appDialogs = { getDialogAsync: (name: string) => messages.push(name) } as unknown as typeof original;
    try {
      const a = await actions(first), b = await actions(second);
      window.fetch = async (_, init) => Response.json(vote(JSON.parse(String(init?.body)).post_id));
      expect(a.votingStateDisabled).to.equal(false);
      await Promise.all([a.generateEndorsement(1), b.generateEndorsement(1)]);
      expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(2);
      window.appUser.calculateVotesLeftForGroup(first.Group);
      expect(messages).to.be.empty;
      const third = idea(45);
      third.Group.configuration.maxNumberOfGroupVotes = "2";
      const limited = await actions(third);
      expect(limited.votingStateDisabled).to.equal(true);
    } finally {
      window.appDialogs = original;
    }
  });

  for (const success of [true, false]) {
    it(`shows a limited group's pending vote on all its controls until ${success ? "confirmation" : "failure"}`, async () => {
      currentGroupVotes(2);
      const limited = (id: number) => {
        const post = idea(id);
        post.Group.configuration.maxNumberOfGroupVotes = 2;
        return post;
      };
      const first = await actions(limited(43));
      const second = await actions(limited(44));
      const duplicate = await actions(limited(43));
      const elsewhere = limited(46);
      elsewhere.group_id = elsewhere.Group.id = 9;
      const other = await actions(elsewhere);
      let finish!: (response: Response) => void;
      window.fetch = () => new Promise(resolve => { finish = resolve; });
      const sending = first.generateEndorsement(1);
      await waitUntil(() => !!finish);
      const late = await actions(limited(45));
      const expectBusy = (el: YpPostActions, busy: boolean) => {
        expect(el.$$(".action-bar")?.getAttribute("aria-busy")).to.equal(String(busy));
        for (const button of [".up-vote-icon", ".down-vote-icon"]) {
          expect(el.$$(button)?.hasAttribute("disabled")).to.equal(busy);
        }
      };
      try {
        for (const el of [first, second, duplicate, late]) expectBusy(el, true);
        expectBusy(other, false);
      } finally {
        finish(success ? Response.json(vote()) : new Response(null, { status: 503 }));
        await sending;
      }
      for (const el of [first, second, duplicate, late, other]) {
        await el.updateComplete;
        expectBusy(el, false);
      }
      window.fetch = async () => Response.json(vote(44));
      await second.generateEndorsement(1);
      expect(second.isEndorsed).to.equal(true);
      expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(success ? 2 : 1);
    });
  }

  it("serializes a limited group's last vote and synchronizes duplicate views and cached records", async () => {
    currentGroupVotes(1);
    const one = idea();
    const two = idea(44);
    const cached = idea();
    one.Group.configuration.maxNumberOfGroupVotes = 1;
    two.Group.configuration.maxNumberOfGroupVotes = 1;
    window.appGlobals.cache = { postItemsCache: { 43: cached } } as unknown as typeof window.appGlobals.cache;
    const first = await actions(one);
    const duplicate = await actions(one);
    const second = await actions(two);
    let requests = 0;
    window.fetch = async (_, init) => {
      requests++;
      const action = JSON.parse(String(init!.body));
      return Response.json(init?.method === "DELETE"
        ? { ...vote(action.post_id, 0), oldEndorsementValue: 1 } : vote(action.post_id));
    };
    await Promise.all([first.generateEndorsement(1), duplicate.generateEndorsement(1), second.generateEndorsement(1)]);
    expect(requests).to.equal(1);
    expect(duplicate.isEndorsed).to.be.true;
    expect(one.counter_endorsements_up).to.equal(5);
    expect(cached.counter_endorsements_up).to.equal(5);
    expect(second.votingStateDisabled).to.be.true;
    expect(first.votingStateDisabled).to.be.false;
    expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(1);
    await first.generateEndorsement(1);
    expect(second.votingStateDisabled).to.be.false;
    expect(cached.counter_endorsements_up).to.equal(4);
    expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(0);
    await second.generateEndorsement(1);
    expect(first.votingStateDisabled).to.be.true;
    expect(requests).to.equal(3);
  });

  it("uses current permissions, session and allowance for online votes and releases failed checks", async () => {
    const post = idea();
    post.Group.configuration.maxNumberOfGroupVotes = 2;
    const el = await actions(post);
    let session = user();
    let settings: YpGroupConfiguration = { canVote: false };
    window.serverApi.isloggedin = async () => session;
    window.serverApi.getGroupConfiguration = async () => settings;
    const writes: string[] = [];
    window.fetch = async (_, options) => {
      writes.push(options!.method!);
      return Response.json(vote());
    };
    await el.generateEndorsement(1);
    settings = { canVote: true, hideDownVoteForPost: true };
    await el.generateEndorsement(-1);
    settings = { canVote: true, maxNumberOfGroupVotes: "1" };
    session = user(account + 1);
    await el.generateEndorsement(1);
    session = { id: account } as YpUserData;
    await el.generateEndorsement(1);
    session = user();
    session.Endorsements = [{ ...vote(44).endorsement, group_id: 8 }];
    await el.generateEndorsement(1);
    expect(writes).to.eql([]);
    expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(1);
    expect(el.shadowRoot!.querySelector('[role="status"]')!.textContent).to.contain("pendingLimit");
    // A confirmed online vote should also remove the matching saved revision.
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.equal(true);
    settings = { canVote: true, maxNumberOfGroupVotes: null };
    await el.generateEndorsement(1);
    expect(writes).to.eql(["POST"]);
    expect(offline.pending()).to.be.empty;
    expect(el.isEndorsed).to.be.true;
  });

  for (const replaced of [false, true]) {
    it(`cleans up only the confirmed vote revision before yielding a contended group lock (replaced: ${replaced})`, async () => {
      const post = idea();
      post.Group.configuration.maxNumberOfGroupVotes = 2;
      currentGroupVotes(2);
      const el = await actions(post);
      expect(await offline.save({ ...pending, groupId: 8 }, account)).to.equal(true);
      let reply!: (response: Response) => void;
      window.fetch = () => new Promise(resolve => { reply = resolve; });
      const voting = el.generateEndorsement(1);
      await waitUntil(() => !!reply);
      if (replaced) {
        expect(await offline.save({ ...pending, groupId: 8, body: JSON.stringify({ post_id: 43, value: -1 }) }, account)).to.be.true;
      }
      const before = offline.pending();
      // Another tab's next operation must see the queue after confirmation,
      // even if the browser immediately grants it the same lock.
      const next = navigator.locks.request(groupVoteLockName(account, 8), () => offline.pending());
      reply(Response.json(vote()));
      const seen = await next;
      await voting;
      expect(el.isEndorsed).to.be.true;
      expect(seen).to.eql(replaced ? before : []);
      expect(offline.pending()).to.eql(seen);
    });
  }

  for (const during of ["fingerprint", "preflight"]) {
    it(`keeps a newer saved vote when the online action waits for its ${during} in an unlimited group`, async () => {
      const el = await actions();
      const initial = { ...pending, groupId: 8 };
      expect(await offline.save(initial, account)).to.be.true;
      const replacement = () => offline.save({ ...initial, body: JSON.stringify({ post_id: 43, value: -1 }) }, account);
      currentGroupVotes(0);
      if (during === "fingerprint") {
        window.appUser.getBrowserFingerprintData = async () => { await replacement(); return {}; };
      } else {
        window.serverApi.getGroupConfiguration = async () => { await replacement(); return { canVote: true }; };
      }
      let writes = 0;
      window.fetch = async () => { writes++; return Response.json(vote()); };
      await el.generateEndorsement(1);
      expect(writes).to.equal(0);
      expect(JSON.parse(offline.pending()[0].body).value).to.equal(-1);
      expect(el.isEndorsed).to.equal(false);
      expect(el.votingStateDisabled).to.equal(false);
      expect(el.shadowRoot!.querySelector('[role="status"]')!.textContent).to.contain("pendingChanged");
    });
  }

  it("does not repeat an online vote or undo another tab's new selection", async () => {
    const post = idea();
    post.Group.configuration.maxNumberOfGroupVotes = 1;
    const el = await actions(post);
    const session = user();
    window.serverApi.isloggedin = async () => session;
    window.serverApi.getGroupConfiguration = async () => post.Group.configuration;
    const cache = window.appGlobals.cache = new YpCache();
    const cached = idea(), row = idea(), selected = idea(), unrelated = idea(44);
    const duplicate = await actions(idea());
    cache.addPostsToCache([cached]);
    cache.cachedPostItem = selected;
    cache.setCurrentPostListForGroup(8, [row, unrelated]);
    row.counter_points = 19;
    selected.counter_endorsements_up = 12;
    const reads: unknown[] = [];
    window.serverApi.getPost = async (id, fresh) => {
      reads.push([id, fresh]);
      return { ...idea(), counter_endorsements_up: 12, counter_endorsements_down: 3 };
    };
    let writes = 0;
    window.fetch = async () => { writes++; return Response.json(vote()); };
    session.Endorsements = [{ ...vote().endorsement, group_id: 8 }];
    await el.generateEndorsement(1);
    expect(el.isEndorsed).to.equal(true);
    expect(reads).to.eql([[43, true]]);
    for (const copy of [post, cached, row, selected, duplicate.post]) {
      expect([copy.counter_endorsements_up, copy.counter_endorsements_down]).to.eql([12, 3]);
    }
    expect(row.counter_points).to.equal(19);
    expect(unrelated.counter_endorsements_up).to.equal(4);
    session.Endorsements = [{ ...vote(43, -1).endorsement, group_id: 8 }];
    await el.generateEndorsement(1);
    expect(el.isOpposed).to.equal(true);
    expect(writes).to.equal(0);
  });

  it("keeps a recorded selection and its prior totals when the count refresh fails or is mismatched", async () => {
    for (const result of [null, idea(44), { ...idea(), group_id: 7 }, { ...idea(), counter_endorsements_down: -1 }]) {
      const post = idea();
      post.Group.configuration.maxNumberOfGroupVotes = 1;
      window.appUser.user = user();
      window.appUser.endorsementPostsIndex = {};
      window.appUser.groupCurrentVoteCountIndex = {};
      window.appGlobals.groupNeedsRefresh = false;
      const el = await actions(post);
      currentGroupVotes(1);
      window.serverApi.isloggedin = async () => ({ ...user(), Endorsements: [{ ...vote().endorsement, group_id: 8 }] });
      window.serverApi.getPost = async () => {
        if (!result) throw new TypeError("Network error");
        return { ...result, counter_endorsements_up: 99 };
      };
      await el.generateEndorsement(1);
      expect(el.isEndorsed).to.be.true;
      expect([post.counter_endorsements_up, post.counter_endorsements_down]).to.eql([4, 1]);
      expect(window.appGlobals.groupNeedsRefresh).to.be.true;
      expect(el.shadowRoot!.querySelector('[role="status"]')!.textContent).not.to.contain("voteFailed");
    }
  });

  it("lets voters remove an existing negative vote when positive votes are exhausted", async () => {
    currentGroupVotes(1);
    const post = idea();
    post.Group.configuration.maxNumberOfGroupVotes = 1;
    window.appUser.updateEndorsementForPost(44, { ...vote(44).endorsement, group_id: 8 });
    window.appUser.updateEndorsementForPost(43, { ...vote(43, -1).endorsement, group_id: 8 });
    const el = await actions(post);
    expect(el.shadowRoot!.querySelector(".up-vote-icon")!.hasAttribute("disabled")).to.be.true;
    expect(el.shadowRoot!.querySelector(".down-vote-icon")!.hasAttribute("disabled")).to.be.false;
    window.fetch = async (_, options) => {
      expect(options!.method).to.equal("DELETE");
      return Response.json({ ...vote(43, 0), oldEndorsementValue: -1 });
    };
    await el.generateEndorsement(-1);
    expect(el.isOpposed).to.be.false;
    expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(1);
    expect(el.shadowRoot!.querySelector(".down-vote-icon")!.hasAttribute("disabled")).to.be.true;
  });

  it("rejects error envelopes, other people's votes and inconsistent post IDs", async () => {
    const el = await actions();
    for (const reply of [{ ...vote(), error: "No vote" }, { ...vote(), isError: true },
      { endorsement: { ...vote().endorsement, user_id: account + 1 } },
      { endorsement: { ...vote().endorsement, Post: { id: 99 } } }]) {
      window.fetch = async () => Response.json(reply);
      await el.generateEndorsement(1);
      expect(el.isEndorsed).to.be.false;
      expect(el.post.counter_endorsements_up).to.equal(4);
    }
  });

  it("reads authoritative totals when another device switches the same vote before our write", async () => {
    const post = idea();
    const previous = { ...vote().endorsement, group_id: 8 };
    window.appUser.updateEndorsementForPost(post.id, previous);
    const el = await actions(post);
    const cached = idea();
    const cache = window.appGlobals.cache = new YpCache();
    cache.addPostsToCache([cached]);
    const reads: unknown[] = [];
    window.serverApi.getPost = async (id, fresh) => {
      reads.push([id, fresh]);
      return { ...idea(), counter_endorsements_up: 3, counter_endorsements_down: 2 };
    };
    let writes = 0;
    window.fetch = async () => {
      writes++;
      return Response.json({ ...vote(43, -1), oldEndorsementValue: -1 });
    };
    await el.generateEndorsement(-1);
    expect(writes).to.equal(1);
    expect(reads).to.eql([[43, true]]);
    expect(el.isOpposed).to.be.true;
    for (const copy of [post, cached]) {
      expect([copy.counter_endorsements_up, copy.counter_endorsements_down]).to.eql([3, 2]);
    }
  });

  it("updates shared data once, handles changing direction, undo, disabled groups and limits", async () => {
    const post = idea();
    const el = await actions(post);
    const mirror = await actions(post);
    const methods: string[] = [];
    const results = [vote(), { ...vote(43, -1), oldEndorsementValue: 1 }, { ...vote(43, 0), oldEndorsementValue: -1 }];
    window.fetch = async (_, options) => {
      methods.push(options!.method!);
      return Response.json(results.shift());
    };
    await el.generateEndorsement(1);
    expect(post.counter_endorsements_up).to.equal(5);
    expect(mirror.isEndorsed).to.equal(true);
    await el.generateEndorsement(-1);
    expect([post.counter_endorsements_up, post.counter_endorsements_down]).to.eql([4, 2]);
    await el.generateEndorsement(-1);
    expect(post.counter_endorsements_down).to.equal(1);
    expect(el.hideVoteCount).to.be.true;
    expect(window.appUser.endorsementPostsIndex[43]).to.be.undefined;
    el.maxNumberOfGroupVotes = el.numberOfGroupVotes = 2;
    await el.generateEndorsement(1);
    expect(el.votingStateDisabled).to.be.true;
    post.Group.configuration.canVote = false;
    el.numberOfGroupVotes = 0;
    await el.generateEndorsement(1);
    expect(methods).to.eql(["POST", "POST", "DELETE"]);
  });

  it("ignores an old response after the account and post change", async () => {
    const el = await actions();
    let resolve!: (response: Response) => void;
    window.fetch = () => new Promise(r => resolve = r);
    const result = el.generateEndorsement(1);
    await waitUntil(() => !!resolve);
    window.appUser.user = user(322);
    el.post = idea(44);
    resolve(Response.json(vote()));
    await result;
    expect(el.votingStateDisabled).to.be.false;
    expect(el.post.counter_endorsements_up).to.equal(4);
    expect(el.endorseValue).to.equal(0);
    expect(window.appUser.endorsementPostsIndex).to.eql({});
  });

  for (const value of [-3, 3]) {
    it(`restores a legacy point vote of ${value} and removes it on a second click`, async () => {
      const point = { id: 9, counter_quality_up: 4, counter_quality_down: 2 };
      const vote = { id: 4, point_id: point.id, value };
      const app = window.appUser;
      app.user!.PointQualities = [vote];
      app._updatePointQualitiesIndex(app.user!);
      const el = await fixture<YpPointActions>(html`<yp-point-actions .point=${point}></yp-point-actions>`);
      const direction = value > 0 ? "up" : "down";
      const button = el.shadowRoot!.querySelector<HTMLElement>(`.point-${direction}-vote-icon`)!;
      expect(button.hasAttribute("selected")).to.be.true;
      expect(button.hasAttribute(`${direction}-voted`)).to.be.true;
      expect(el.pointQualityValue).to.equal(Math.sign(value));

      const methods: string[] = [];
      window.fetch = async (_, init) => {
        methods.push(init!.method!);
        return Response.json({ pointQuality: { ...vote, value: 0 }, oldPointQualityValue: Math.sign(value) });
      };
      button.click();
      await waitUntil(() => !app.pointQualitiesIndex[point.id]);
      expect(methods).to.eql(["DELETE"]);
      expect(el.isUpVoted || el.isDownVoted).to.be.false;
      expect(point.counter_quality_up).to.equal(value > 0 ? 3 : 4);
      expect(point.counter_quality_down).to.equal(value < 0 ? 1 : 2);
    });
  }

  it("recovers from a failed point vote without changing its totals or selection", async () => {
    const point = { id: 9, counter_quality_up: 1, counter_quality_down: 0 };
    const el = await fixture<YpPointActions>(html`<yp-point-actions .point=${point}></yp-point-actions>`);
    window.fetch = async () => new Response(null, { status: 503 });
    await el.generatePointQuality(-1);
    expect(el.isDownVoted).to.be.false;
    expect(point.counter_quality_down).to.equal(0);
    expect(el.shadowRoot!.querySelector('[role=status]')!.textContent).to.contain("voteFailed");
    window.fetch = async () => Response.json({ pointQuality: { id: 4, point_id: 9, value: -1 } });
    await el.generatePointQuality(-1);
    expect(el.isDownVoted).to.be.true;
    expect(point.counter_quality_down).to.equal(1);
  });
});

describe("offline review", () => {
  const peer = new YpOffline();
  peer.showToast = () => {};

  beforeEach(() => {
    window.serverApi.getPost = async id => idea(id);
  });

  for (const locks of [true, false]) {
    for (const operation of ["discard", "claim", "confirmation"]) {
      it(`keeps a vote saved by another tab during ${operation} using ${locks ? "Web Locks" : "IndexedDB"}`, async () => {
        if (!locks) Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
        const initial = { ...pending, groupId: 8 };
        await offline.save(initial, account);
        const [reviewed] = offline.pending();
        const next = { ...initial, body: JSON.stringify({ post_id: 43, value: -1 }) };
        window.serverApi.isloggedin = async () => user();
        window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
        window.fetch = async () => Response.json(vote());
        // Start the other tab's edit after the revision check but immediately
        // before the original mutation touches the shared storage key.
        const { setItem, removeItem } = Storage.prototype;
        let saving: Promise<boolean> | undefined;
        Storage.prototype.removeItem = function (key) {
          if (key === reviewed.key && operation !== "claim") saving = Promise.resolve(peer.save(next, account));
          return removeItem.call(this, key);
        };
        Storage.prototype.setItem = function (key, value) {
          if (key === reviewed.key && operation === "claim" && JSON.parse(value).status === "unconfirmed") {
            saving = Promise.resolve(peer.save(next, account));
          }
          return setItem.call(this, key, value);
        };
        try {
          if (operation === "discard") expect(await offline.discard(reviewed)).to.be.true;
          else expect(await offline.send(reviewed)).to.equal("sent");
          expect(await saving).to.equal(true);
          expect(offline.pendingVote(43)?.body).to.equal(next.body);
          expect(await offline.discard(reviewed)).to.equal(false);
          expect(offline.pendingVote(43)?.status).to.equal("pending");
        } finally {
          Object.assign(Storage.prototype, { setItem, removeItem });
        }
      });
    }

    it(`rechecks the account when the vote save acquires ${locks ? "Web Locks" : "IndexedDB"}`, async () => {
      if (!locks) Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
      const saving = offline.save({ ...pending, groupId: 8 }, account);
      window.appUser.user = user(322);
      expect(await saving).to.equal(false);
      window.appUser.user = user();
      expect(offline.pendingVote(43)).to.equal(undefined);
    });
  }

  it("reports a failed offline vote when the fallback cannot serialize its save", async () => {
    const card = await actions();
    setOnline(false);
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    const open = indexedDB.open;
    indexedDB.open = () => { throw new DOMException("Storage blocked", "SecurityError"); };
    try {
      await card.generateEndorsement(1);
      await card.updateComplete;
      expect(card.$$("[role=status]")!.textContent).to.include("pendingSaveFailed");
      expect(offline.pendingVote(43)).to.equal(undefined);
    } finally {
      indexedDB.open = open;
    }
  });

  it("applies fresh totals even when the replaying voter has no prior selection", async () => {
    const card = await actions();
    const cache = window.appGlobals.cache = new YpCache();
    const row = idea();
    row.counter_points = 9;
    cache.setCurrentPostListForGroup(8, [row]);
    const reads: unknown[] = [];
    window.serverApi.getPost = async (id, fresh) => {
      reads.push([id, fresh]);
      return { ...idea(id), counter_endorsements_up: 6, counter_endorsements_down: 3 };
    };
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
    window.fetch = async () => Response.json(vote());
    await offline.save({ ...pending, groupId: 8 }, account);
    expect(await offline.send(offline.pending()[0])).to.equal("sent");
    expect(reads).to.eql([[43, true]]);
    for (const post of [card.post, row]) {
      expect([post.counter_endorsements_up, post.counter_endorsements_down]).to.eql([7, 3]);
    }
    expect(row.counter_points).to.equal(9);
  });

  for (const kind of ["post", "vote"] as const) {
    it(`keeps the reviewed ${kind} draft when another device spends the final vote during the write`, async () => {
      window.serverApi.isloggedin = async () => user();
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true, maxNumberOfGroupVotes: "1" });
      let writes = 0;
      window.fetch = async () => {
        writes++;
        return Response.json({ code: "GROUP_VOTE_LIMIT", isError: true }, { status: 409 });
      };
      await offline.save(kind === "vote" ? { ...pending, groupId: 8 }
        : { kind, method: "POST", targetId: 8, body: "name=Keep", summary: "Keep" }, account);
      const [reviewed] = offline.pending();
      expect(await offline.send(reviewed)).to.equal("limit");
      expect(offline.pending()).to.eql([reviewed]);
      expect(writes).to.equal(1);
      expect(window.appUser.endorsementPostsIndex[43]).to.equal(undefined);
    });
  }

  for (const kind of ["post", "point"] as const) {
    it(`does not send a ${kind} when the fallback cannot serialize the claim`, async () => {
      const action: YpPendingAction = { kind, method: "POST", targetId: 8, summary: "Keep",
        body: kind === "post" ? "name=Keep" : JSON.stringify({ postId: 43, value: 1, content: "Keep" }) };
      await offline.save(action, account);
      const [reviewed] = offline.pending();
      window.serverApi.isloggedin = async () => user();
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
      let writes = 0;
      window.fetch = async () => { writes++; return Response.json({ id: 1 }); };
      Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
      const open = indexedDB.open;
      indexedDB.open = () => { throw new DOMException("Storage blocked", "SecurityError"); };
      try {
        expect(await offline.send(reviewed)).to.equal("failed");
        expect(writes).to.equal(0);
        expect(offline.pending()).to.eql([reviewed]);
      } finally {
        indexedDB.open = open;
      }
    });
  }

  it("allows a rejected claim to be reviewed again without Web Locks, even for a legacy draft", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => ({ maxNumberOfGroupVotes: 1 });
    await offline.save({ kind: "post", method: "POST", targetId: 8, body: "name=Keep", summary: "Keep" }, account);
    const [item] = offline.pending();
    delete item.revision;
    localStorage.setItem(item.key, JSON.stringify(item));
    let writes = 0;
    window.fetch = async () => ++writes === 1
      ? Response.json({ code: "GROUP_VOTE_LIMIT", isError: true }, { status: 409 })
      : Response.json({ id: 91, group_id: 8 });
    expect(await offline.send(item)).to.equal("limit");
    expect(offline.pending()).to.eql([item]);
    expect(await offline.send(item)).to.equal("sent");
    expect(offline.pending()).to.be.empty;
    // A second tab may not have received the storage event yet.
    localStorage.setItem(item.key, JSON.stringify(item));
    expect(await offline.send(item)).to.equal("changed");
    expect(writes).to.equal(2);
  });

  for (const kind of ["vote", "point"] as const) {
    it(`retains the reviewed ${kind} on a definitive group restriction after preflight`, async () => {
      window.serverApi.isloggedin = async () => user();
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true, allowPointAudioUploads: true });
      window.serverApi.getPost = async () => idea();
      await offline.save(kind === "vote" ? { ...pending, groupId: 8 } : {
        kind, method: "POST", targetId: 8, summary: "Recording",
        body: JSON.stringify({ postId: 43, value: -1, audioId: 15 }),
      }, account);
      const [reviewed] = offline.pending();
      const code = kind === "vote" ? "GROUP_VOTING_CLOSED" : "GROUP_DEBATE_CLOSED";
      window.fetch = async () => Response.json({ code, isError: true }, { status: 409 });
      expect(await offline.send(reviewed)).to.equal("closed");
      expect(offline.pending()).to.eql([reviewed]);
      const uncertain = { ...reviewed, status: "unconfirmed" as const };
      localStorage.setItem(reviewed.key, JSON.stringify(uncertain));
      expect(await offline.send(uncertain)).to.equal("closed");
      expect(offline.pending()).to.eql([uncertain]);
      expect(window.appUser.endorsementPostsIndex[43]).not.to.exist;
    });
  }

  it("retains an idea when the server closes posting after a successful preflight", async () => {
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => ({ canAddNewPosts: true });
    const urls: string[] = [];
    window.fetch = async url => {
      urls.push(String(url));
      return Response.json({ code: "GROUP_POSTS_CLOSED", isError: true }, { status: 409 });
    };
    await offline.save({ kind: "post", method: "POST", targetId: 8, body: "name=Keep", summary: "Keep" }, account);
    const [reviewed] = offline.pending();
    expect(await offline.send(reviewed)).to.equal("closed");
    expect(offline.pending()).to.eql([reviewed]);
    const editor = new YpPostEdit();
    const form = await fixture<YpForm>(html`
      <yp-form><form action="/posts/8" method="POST"><input name="name" value="Keep" /></form></yp-form>
    `);
    form.addEventListener("yp-form-error", event => editor._formError(event as CustomEvent));
    expect(await form.submit(undefined, account)).to.be.false;
    expect(editor.validationErrorMessage).to.equal("pendingRestricted");
    expect(form.querySelector("input")!.value).to.equal("Keep");
    expect(urls).to.eql(["/api/pending/posts/8", "/api/pending/posts/8"]);
  });

  for (const kind of ["post", "point", "vote"] as const) {
    it(`confirms a ${kind} exactly once when IndexedDB fails after delivery`, async () => {
      Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
      window.serverApi.isloggedin = async () => user();
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
      await offline.save(kind === "vote" ? { ...pending, groupId: 8 } : {
        kind, targetId: 8, method: "POST", summary: "Keep",
        body: kind === "post" ? "name=Keep" : JSON.stringify({ postId: 43, value: 1, content: "Keep" }),
      }, account);
      const [item] = offline.pending();
      const open = indexedDB.open;
      let writes = 0;
      let attempt!: YpPendingSubmission;
      window.fetch = async () => {
        writes++;
        attempt = offline.pending()[0];
        indexedDB.open = () => { throw new DOMException("Storage blocked", "SecurityError"); };
        return Response.json(kind === "vote" ? vote() : kind === "point"
          ? { id: 312, post_id: 43, group_id: 8 }
          : { id: 61, group_id: 8, newEndorsement: vote(61).endorsement });
      };
      try {
        expect(await offline.send(item)).to.equal("sent");
      } finally {
        indexedDB.open = open;
      }
      expect(offline.pending()).to.be.empty;
      const other = new YpOffline();
      other.showToast = () => {};
      expect(other.pending()).to.be.empty;
      expect(await other.send(attempt)).to.equal("changed");
      expect(writes).to.equal(1);
      if (kind === "point") expect(offline.lastSentPointId(43)).to.equal(312);
      else expect(window.appUser.endorsementPostsIndex[kind === "post" ? 61 : 43].value).to.equal(1);
    });
  }

  it("retires a confirmed idea even if local storage refuses removal", async () => {
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => ({});
    await offline.save({ kind: "post", targetId: 8, method: "POST", body: "name=Keep", summary: "Keep" }, account);
    const [item] = offline.pending();
    let attempt!: YpPendingSubmission;
    let writes = 0;
    window.fetch = async () => {
      writes++;
      attempt = offline.pending()[0];
      return Response.json({ id: 61, group_id: 8, newEndorsement: vote(61).endorsement });
    };
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === item.key) throw new DOMException("Read-only storage", "SecurityError");
      return remove.call(this, key);
    };
    try {
      expect(await offline.send(item)).to.equal("sent");
    } finally {
      Storage.prototype.removeItem = remove;
    }
    expect(offline.pending()).to.be.empty;
    expect(localStorage.getItem(item.key)).not.to.contain("name=Keep");
    expect(await offline.send(attempt)).to.equal("changed");
    expect(writes).to.equal(1);
    expect(window.appUser.endorsementPostsIndex[61].value).to.equal(1);
  });

  it("keeps a newer vote if the original confirmation has to bypass failed IndexedDB cleanup", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
    await offline.save({ ...pending, groupId: 8 }, account);
    const [item] = offline.pending();
    const next = { ...item, revision: "replacement", body: JSON.stringify({ post_id: 43, value: -1 }) };
    const open = indexedDB.open;
    window.fetch = async () => {
      localStorage.setItem(item.key, JSON.stringify(next));
      indexedDB.open = () => { throw new DOMException("Storage blocked", "SecurityError"); };
      return Response.json(vote());
    };
    try {
      expect(await offline.send(item)).to.equal("sent");
    } finally {
      indexedDB.open = open;
    }
    expect(offline.pending()).to.eql([next]);
    expect(window.appUser.endorsementPostsIndex[43].value).to.equal(1);
  });

  it("releases a failed no-lock claim before the next explicit review", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => ({});
    const other = new YpOffline();
    other.showToast = () => {};
    await offline.save({ kind: "point", targetId: 8, method: "POST", summary: "Try again",
      body: JSON.stringify({ postId: 43, value: 1, content: "Try again" }) }, account);
    let reply!: (response: Response) => void;
    window.fetch = () => new Promise(resolve => { reply = resolve; });
    const sending = offline.send(offline.pending()[0]);
    await waitUntil(() => !!reply);
    const [attempt] = other.pending();
    expect(attempt.status).to.equal("unconfirmed");
    expect(await other.send(attempt)).to.equal("changed");
    reply(new Response(null, { status: 503 }));
    expect(await sending).to.equal("failed");
    window.fetch = async () => Response.json({ id: 76, post_id: 43, group_id: 8 });
    expect(await other.send(attempt)).to.equal("sent");
    expect(offline.pending()).to.be.empty;
  });

  it("identifies duplicate summaries by group, idea, argument side and recording without exposing the request", async () => {
    const summary = "Safer crossing";
    for (const targetId of [8, 9]) {
      expect(offline.save({
        kind: "post", targetId, method: "POST", summary, body: "name=Safer+crossing&hidden=private",
      }, account)).to.be.true;
    }
    for (const [value, media] of [[1, { audioId: 62 }], [-1, { videoId: 63 }], [1, { audioId: 64 }]] as const) {
      expect(offline.save({
        kind: "point", targetId: 8, method: "POST", summary,
        body: JSON.stringify({ postId: 43, value, ...media, fingerprint: "private" }),
      }, account)).to.be.true;
    }
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.be.true;
    // Older votes may have only the idea ID, and some have no summary.
    expect(await offline.save({
      ...pending, method: "DELETE", targetId: 44, summary: "", body: JSON.stringify({ post_id: 44, value: -1 }),
    }, account)).to.be.true;

    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    const shadow = ui.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>(".review")!.click();
    await ui.updateComplete;
    const rows = [...shadow.querySelectorAll("dialog[open] li")].map(row => row.textContent!.replace(/\s+/g, " "));
    expect(rows).to.have.length(7);
    expect(rows.filter(text => text.includes(summary))).to.have.length(6);
    for (const labels of [
      ["pendingPost", "groupHeader #8"], ["pendingPost", "groupHeader #9"],
      ["pendingPoint", "pointForShort", "groupHeader #8", "post.yourPost #43", "uploadAudio #62"],
      ["pendingPoint", "pointForShort", "groupHeader #8", "post.yourPost #43", "uploadAudio #64"],
      ["pendingPoint", "pointAgainstShort", "groupHeader #8", "post.yourPost #43", "uploadVideo #63"],
      ["post.up_vote", "groupHeader #8", "post.yourPost #43"],
      ["pendingRemoveVote", "post.yourPost #44"],
    ]) {
      expect(rows.filter(row => labels.every(label => row.includes(label))), labels.join(", ")).to.have.length(1);
    }
    expect(shadow.textContent).not.to.match(/undefined|private|fingerprint/);
  });

  it("distinguishes older fixed-title ideas by visible answers and the initial argument only", async () => {
    const group = idea().Group;
    Object.assign(group, { id: 8 });
    group.configuration.structuredQuestionsJson = [
      { uniqueId: "rich", text: "<em>Area &amp; need</em>", type: "textArea", richTextAllowed: true },
      { uniqueId: "plain", text: "Note", type: "textField" },
      { uniqueId: "hidden", text: "Private", type: "textField", hiddenToUser: true },
      { uniqueId: "secret", text: "Access", type: "checkboxes", checkboxes: [
        { text: "Code", isSpecify: true, subType: "password" },
      ] },
    ];
    window.appGlobals.currentGroup = group;
    for (const [place, point] of [["Park", "More shade"], ["Lake", "Safer paths"]]) {
      const body = new URLSearchParams({
        name: "Same title", pointFor: point, pointValCode: "private code", referrer: "private URL",
        structuredAnswersJson: JSON.stringify([
          { uniqueId: "rich", value: "<p>" + place + " &amp; trees</p><script>private script</script>" },
          { uniqueId: "plain", value: "<b>literal</b>" },
          { uniqueId: "plain", value: { metadata: "private data" } },
          { uniqueId: "hidden", value: "private answer" },
          { uniqueId: "secret", value: "Code:password-value" },
          { uniqueId: "unknown", value: "private unknown" },
        ]),
      }).toString();
      expect(offline.save({ kind: "post", targetId: 8, method: "POST", summary: "Same title", body }, account)).to.be.true;
    }
    const originals = offline.pending();
    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    const shadow = ui.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>(".review")!.click();
    await ui.updateComplete;
    const rows = [...shadow.querySelectorAll("dialog[open] li")].map(row => row.textContent!);
    expect(rows).to.have.length(2);
    expect(rows.some(text => text.includes("Area & need: Park & trees") && text.includes("More shade"))).to.be.true;
    expect(rows.some(text => text.includes("Area & need: Lake & trees") && text.includes("Safer paths"))).to.be.true;
    expect(rows.every(text => text.includes("Note: <b>literal</b>"))).to.be.true;
    expect(shadow.querySelector("li b, li script, li em")).to.equal(null);
    expect(shadow.textContent).not.to.match(/private|password-value|referrer|pointValCode|uniqueId|\[object Object\]/i);
    expect(offline.pending()).to.eql(originals);
  });

  it("does not reuse an older preview containing answers with a shared private ID", async () => {
    const group = idea().Group;
    group.configuration.structuredQuestionsJson = [
      { uniqueId: "area", text: "Area", type: "textField" },
      { uniqueId: "contact", text: "Name", type: "textField" },
      { uniqueId: "contact", text: "Phone", type: "textField", hiddenToUser: true },
    ];
    window.appGlobals.currentGroup = group;
    const body = new URLSearchParams({ name: "Proposal", pointFor: "For better access",
      structuredAnswersJson: JSON.stringify([
        { uniqueId: "area", value: "Harbour" }, { uniqueId: "contact", value: "Private phone" },
      ]) }).toString();
    for (const targetId of [8, 9]) {
      offline.save({ kind: "post", targetId, method: "POST", body,
        summary: "Proposal · Area: Harbour · Name: Private phone" }, account);
    }
    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    ui.$$("button.review")!.click();
    await ui.updateComplete;
    const rows = [...ui.shadowRoot!.querySelectorAll("dialog[open] li")].map(row => row.textContent!);
    expect(rows).to.have.length(2);
    expect(rows.every(text => text.includes("For better access") && !text.includes("Private phone"))).to.be.true;
    expect(rows.filter(text => text.includes("Harbour"))).to.have.length(1);
  });

  it("shows the argument but never raw answers for older drafts without a usable schema", async () => {
    for (const data of ['[{"uniqueId":"old","value":"private"}]', "private malformed JSON"]) {
      const body = new URLSearchParams({ name: "Proposal", pointFor: "Quieter traffic", structuredAnswersJson: data });
      expect(offline.save({ kind: "post", targetId: 8, method: "POST", summary: "Proposal",
        body: body.toString() }, account)).to.be.true;
    }
    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    const shadow = ui.shadowRoot!;
    expect([...shadow.querySelectorAll("li")].every(row => row.textContent!.includes("Quieter traffic"))).to.be.true;
    expect(shadow.textContent).not.to.include("private");
    window.appGlobals.currentGroup = { ...idea().Group, id: 8, configuration: {
      structuredQuestionsJson: [{ uniqueId: "new", type: "textField", text: "New" }],
    } };
    ui.requestUpdate();
    await ui.updateComplete;
    expect(shadow.querySelectorAll("li")).to.have.length(2);
    expect(shadow.textContent).not.to.include("private");
  });

  it("isolates destination numbers in right-to-left names, including older moved drafts", async () => {
    for (const groupId of [8, 9]) {
      const targetId = 40 + groupId;
      expect(await offline.save({
        ...pending, groupId, targetId, groupName: "شوارع آمنة",
        body: JSON.stringify({ post_id: targetId, value: -1 }),
      }, account)).to.be.true;
    }
    const older = offline.pending().find(item => item.groupId === 9)!;
    localStorage.setItem(older.key, JSON.stringify({
      ...older, groupName: undefined, movedToGroup: "طرق جديدة #9",
    }));
    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    const labels = [...ui.shadowRoot!.querySelectorAll(".destination")];
    const ids = labels.flatMap(label => [...label.querySelectorAll('bdi[dir="ltr"]')].map(node => node.textContent));
    expect(ids.sort()).to.eql(["#48", "#49", "#8", "#9"]);
    expect(labels.map(label => label.textContent).join(" ")).to.include("طرق جديدة #9").and.include("شوارع آمنة #8");
  });

  for (const kind of ["vote", "point"] as const) {
    it(`requires a fresh review before sending a ${kind} for a moved post`, async () => {
      window.serverApi = new YpServerApi();
      const action: YpPendingAction = kind === "vote" ? { ...pending, groupId: 8, groupVoteLimit: 3 } : {
        kind, targetId: 8, method: "POST", body: JSON.stringify({ postId: 43, value: 1, content: "My point" }), summary: "My point",
      };
      expect(await offline.save(action, account)).to.equal(true);
      const [original] = offline.pending();
      const writes: string[] = [], settings: string[] = [];
      let limit = 1;
      window.fetch = async (url, init) => {
        if (String(url).endsWith("/isloggedin")) return Response.json({ id: account, Endorsements: [
          { ...vote(44).endorsement, Post: { group_id: 9 } },
        ] });
        if (url === "/api/posts/43") {
          expect(init?.cache).to.equal("no-store");
          expect(init?.redirect).to.equal("error");
          return Response.json({ id: 43, group_id: 9, Group: { id: 9, name: "School streets" } });
        }
        if (String(url).endsWith("/configuration")) {
          settings.push(String(url));
          return Response.json({ canVote: true, maxNumberOfGroupVotes: limit, disableDebate: limit === 1 });
        }
        writes.push(String(url));
        expect(init?.body).to.equal(action.body);
        return Response.json(kind === "vote" ? vote() : { id: 25, post_id: 43, group_id: 9 });
      };
      expect(await offline.send(original)).to.equal("changed");
      const [updated] = offline.pending();
      expect(updated.revision).not.to.equal(original.revision);
      expect(updated.status).to.equal("pending");
      expect(updated.body).to.equal(original.body);
      expect(updated.groupName).to.equal("School streets");
      expect(kind === "vote" ? updated.groupId : updated.targetId).to.equal(9);
      expect(await offline.send(original)).to.equal("changed");
      expect(settings).to.be.empty;
      expect(writes).to.be.empty;
      expect(await offline.send(updated)).to.equal(kind === "vote" ? "limit" : "closed");
      expect(writes).to.be.empty;
      expect(offline.pending()).to.eql([updated]);
      limit = 2;
      expect(await offline.send(updated)).to.equal("sent");
      expect(writes).to.eql([kind === "vote" ? "/api/pending/posts/43/endorse" : "/api/pending/points/9"]);
      expect(settings).to.eql(Array(2).fill("/api/groups/9/configuration"));
      expect(offline.pending()).to.be.empty;
    });
  }

  for (const operation of ["point", "vote", "undo"] as const) {
    it(`keeps a ${operation} when the post moves during the write and requires another review`, async () => {
      const action: YpPendingAction = operation === "point" ? {
        kind: "point", method: "POST", targetId: 8, summary: "More trees",
        body: JSON.stringify({ postId: 43, content: "More trees", value: 1 }),
      } : { ...pending, method: operation === "undo" ? "DELETE" : "POST", groupId: 8 };
      expect(await offline.save(action, account)).to.equal(true);
      const [item] = offline.pending();
      const reviewed = { ...item, status: operation === "undo" ? "unconfirmed" as const : item.status };
      localStorage.setItem(item.key, JSON.stringify(reviewed));
      const writes: (string | null)[] = [];
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
      window.serverApi.getPost = async () => writes.length ? {
        ...idea(), group_id: 9, Group: { ...idea().Group, id: 9, name: "New destination" },
      } : idea();
      window.fetch = async (url, init) => {
        if (String(url).endsWith("/isloggedin")) return Response.json({
          id: account, Endorsements: operation === "undo" ? [vote().endorsement] : [],
        });
        writes.push(new Headers(init?.headers).get("X-YP-Pending-Group"));
        return Response.json({ code: "PENDING_GROUP_CHANGED" }, { status: 409 });
      };
      expect(await offline.send(reviewed)).to.equal("changed");
      const [moved] = offline.pending();
      expect(moved.revision).not.to.equal(reviewed.revision);
      expect(moved.groupName).to.equal("New destination");
      expect(moved.kind === "point" ? moved.targetId : moved.groupId).to.equal(9);
      expect(moved.status).to.equal(reviewed.status);
      expect(moved.body).to.equal(reviewed.body);
      expect(await offline.send(reviewed)).to.equal("changed");
      expect(writes).to.eql(["8"]);
    });
  }

  for (const status of ["pending", "unconfirmed"] as const) {
    it(`restores a ${status} removal if the reviewed vote changed before the server lock`, async () => {
      expect(await offline.save({ ...pending, method: "DELETE", groupId: 8 }, account)).to.be.true;
      const [item] = offline.pending();
      const reviewed = { ...item, status };
      localStorage.setItem(item.key, JSON.stringify(reviewed));
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
      window.serverApi.getPost = async () => idea();
      const writes: string[] = [];
      window.fetch = async (url, init) => {
        if (String(url).endsWith("/isloggedin")) return Response.json({
          id: account, Endorsements: [vote().endorsement],
        });
        writes.push(init!.method!);
        return Response.json({ code: "PENDING_VOTE_CHANGED" }, { status: 409 });
      };
      expect(await offline.send(reviewed)).to.equal("changed");
      expect(offline.pending()).to.eql([reviewed]);
      expect(writes).to.eql(["DELETE"]);
    });
  }

  it("does not overwrite a newer vote or clear an uncertain result on an unrelated conflict", async () => {
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.equal(true);
    const [item] = offline.pending();
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
    let replaced = false;
    window.fetch = async url => {
      if (String(url).endsWith("/isloggedin")) return Response.json(user());
      if (replaced) localStorage.setItem(item.key, JSON.stringify({ ...item, revision: "newer" }));
      return Response.json({ code: replaced ? "PENDING_GROUP_CHANGED" : "OTHER" }, { status: 409 });
    };
    expect(await offline.send(item)).to.equal("failed");
    const [uncertain] = offline.pending();
    expect(uncertain.status).to.equal("unconfirmed");
    replaced = true;
    expect(await offline.send(uncertain)).to.equal("changed");
    expect(offline.pending()).to.eql([{ ...item, revision: "newer" }]);
  });

  it("reserves a group vote for a pending idea and releases it on failure without locking a same-numbered post", async () => {
    const post = idea();
    post.Group.configuration.maxNumberOfGroupVotes = 1;
    const controls = await actions(post);
    const other = idea(8);
    other.group_id = other.Group.id = 9;
    other.Group.configuration.maxNumberOfGroupVotes = 1;
    const separate = await actions(other);
    expect(offline.save({
      kind: "post", method: "POST", targetId: 8, body: "name=Idea", summary: "Idea",
    }, account)).to.equal(true);
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.equal(true);
    const items = offline.pending();
    const draft = items.find(item => item.kind === "post")!;
    const pendingVote = items.find(item => item.kind === "vote")!;
    let finish!: (response: Response) => void;
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true, maxNumberOfGroupVotes: 1 });
    window.fetch = async url => String(url).endsWith("/isloggedin")
      ? Response.json(user()) : new Promise(resolve => { finish = resolve; });
    const sending = offline.send(draft);
    await waitUntil(() => !!finish);
    try {
      await controls.updateComplete;
      expect(controls.votingStateDisabled).to.equal(true);
      expect(separate.votingStateDisabled).to.equal(false);
      expect(await offline.send(pendingVote)).to.equal("changed");
    } finally {
      finish(new Response(null, { status: 503 }));
      expect(await sending).to.equal("failed");
    }
    await controls.updateComplete;
    expect(controls.votingStateDisabled).to.equal(false);
    expect(offline.pending()).to.deep.include(pendingVote);
  });

  it("leaves a pending idea untouched if the author has used the last vote", async () => {
    expect(offline.save({
      kind: "post", method: "POST", targetId: 8, body: "name=Idea", summary: "Idea",
    }, account)).to.equal(true);
    const [item] = offline.pending();
    const writes: string[] = [];
    window.fetch = async url => {
      if (String(url).endsWith("/isloggedin")) {
        return Response.json({ id: account, Endorsements: [{ ...vote().endorsement, Post: { group_id: 8 } }] });
      }
      writes.push(String(url));
      return Response.json({ id: 45, group_id: 8, user_id: account });
    };
    window.serverApi.getGroupConfiguration = async () => ({ maxNumberOfGroupVotes: "1" });
    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    const shadow = ui.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>(".review")!.click();
    shadow.querySelector<HTMLButtonElement>("dialog[open] li button")!.click();
    await waitUntil(() => shadow.querySelector('[role="status"]')?.textContent?.trim() === "pendingIdeaLimit");
    expect(offline.pending()).to.eql([item]);
    expect(writes).to.be.empty;
    window.serverApi.getGroupConfiguration = async () => ({ maxNumberOfGroupVotes: "0" });
    expect(await offline.send(item)).to.equal("sent");
    expect(writes).to.eql(["/api/pending/posts/8"]);
  });

  it("keeps pending ideas until the destination confirms that it accepts submissions", async () => {
    const body = "name=My+idea&description=More+text";
    expect(offline.save({ kind: "post", targetId: 8, method: "POST", body, summary: "My idea" }, account)).to.be.true;
    const [saved] = offline.pending();
    const checks: RequestInit[] = [];
    const writes: unknown[] = [];
    let response: Response | undefined;
    window.fetch = async (url, init) => {
      if (String(url).endsWith("/isloggedin")) return Response.json(user());
      if (url === "/api/groups/8/configuration") {
        checks.push(init!);
        if (!response) throw new TypeError("Connection lost");
        return response;
      }
      writes.push([url, init?.method, init?.body]);
      return Response.json({ id: 45, group_id: 8, user_id: account });
    };
    response = Response.json({ canAddNewPosts: false });
    expect(await offline.send(saved)).to.equal("closed");
    for (response of [undefined, new Response("Sign in"), new Response(null, { status: 503 }),
      Response.json({ canAddNewPosts: true }, { status: 429 }), Response.json(null), Response.json([]),
      Response.json({ isError: true })]) {
      expect(await offline.send(saved)).to.equal("failed");
    }
    expect(writes).to.be.empty;
    expect(offline.pending()).to.eql([saved]);
    response = Response.json({ canAddNewPosts: true });
    expect(await offline.send(saved)).to.equal("sent");
    expect(checks).to.have.length(9);
    expect(checks.every(options => options.cache === "no-store" && options.redirect === "error")).to.equal(true);
    expect(writes).to.eql([["/api/pending/posts/8", "POST", body]]);
    expect(offline.pending()).to.be.empty;
  });

  it("checks the destination's current administrators before replaying a restricted debate", async () => {
    const body = JSON.stringify({ postId: 43, content: "Still open for admins", value: 1 });
    await offline.save({ kind: "point", targetId: 8, method: "POST", body, summary: "Mine" }, account);
    const [item] = offline.pending();
    const settings = { disableDebate: true, allowAdminsToDebate: true, hidePointFor: false };
    window.serverApi.isloggedin = async () => user();
    window.serverApi.getGroupConfiguration = async () => settings;
    let adminGroup = 9;
    const writes: unknown[] = [];
    window.fetch = async (url, options) => {
      if (url === "/api/users/loggedInUser/adminRights") {
        expect(options?.cache).to.equal("no-store");
        return Response.json({ GroupAdmins: [{ id: adminGroup }], CommunityAdmins: [{ id: 8 }] });
      }
      writes.push([url, options?.body]);
      return Response.json({ id: 27, group_id: 8, post_id: 43 });
    };
    window.appUser.adminRights = { GroupAdmins: [{ id: 8 }] } as YpAdminRights;
    expect(await offline.send(item)).to.equal("closed");
    expect(offline.pending()).to.eql([item]);
    window.appUser.adminRights = undefined;
    adminGroup = 8;
    settings.hidePointFor = true;
    expect(await offline.send(item)).to.equal("closed");
    expect(writes).to.be.empty;
    settings.hidePointFor = false;
    expect(await offline.send(item)).to.equal("sent");
    expect(writes).to.eql([["/api/pending/points/8", body]]);
    expect(offline.pending()).to.be.empty;
  });

  it("checks current debate and side restrictions before sending a saved argument", async () => {
    window.serverApi.getAdminRights = async () => 0;
    const writes: string[] = [];
    let configuration: unknown;
    let checks = 0;
    window.fetch = async (url, init) => {
      if (String(url).endsWith("/isloggedin")) return Response.json(user());
      if (url === "/api/groups/8/configuration") {
        checks++;
        expect(init?.cache).to.equal("no-store");
        return Response.json(configuration);
      }
      writes.push(String(url));
      return Response.json({ id: 27, group_id: 8, post_id: 43 });
    };
    for (const value of [1, -1]) {
      expect(offline.save({
        kind: "point", targetId: 8, method: "POST", body: JSON.stringify({ postId: 43, content: "My point", value }),
        summary: "My point",
      }, account)).to.equal(true);
      const [saved] = offline.pending();
      for (configuration of [null, { error: true }, []]) {
        expect(await offline.send(saved)).to.equal("failed");
      }
      for (configuration of [{ hideDebate: true }, { disableDebate: true },
        { disableDebate: true, allowAdminsToDebate: true },
        value === 1 ? { hidePointFor: true } : { hidePointAgainst: true }]) {
        expect(await offline.send(saved)).to.equal("closed");
        expect(offline.pending()).to.eql([saved]);
      }
      expect(writes).to.have.length(value === 1 ? 0 : 1);
      configuration = value === 1 ? { hidePointAgainst: true } : { hidePointFor: true };
      expect(await offline.send(saved)).to.equal("sent");
    }
    expect(checks).to.equal(16);
    expect(writes).to.eql(["/api/pending/points/8", "/api/pending/points/8"]);
  });

  for (const [field, permission, other] of [
    ["audioId", "allowPointAudioUploads", "allowPointVideoUploads"],
    ["videoId", "allowPointVideoUploads", "allowPointAudioUploads"],
  ] as const) {
    it(`retains the saved ${field} when the destination disallows that recording`, async () => {
      const body = JSON.stringify({ postId: 43, content: "Explain this", value: 1, [field]: 62 });
      expect(offline.save({ kind: "point", targetId: 8, method: "POST", body, summary: "Recording" }, account)).to.be.true;
      window.serverApi.isloggedin = async () => user();
      const writes: unknown[] = [];
      window.fetch = async (url, init) => {
        writes.push([url, init?.body]);
        return Response.json({ id: 27, group_id: Number(String(url).split("/").at(-1)), post_id: 43 });
      };
      const [original] = offline.pending();
      window.serverApi.getGroupConfiguration = async () => ({ [permission]: false, [other]: true });
      expect(await offline.send(original)).to.equal("closed");
      expect(offline.pending()).to.eql([original]);
      window.serverApi.getPost = async () => ({ ...idea(), group_id: 9, Group: { ...idea().Group, id: 9 } });
      expect(await offline.send(original)).to.equal("changed");
      const [moved] = offline.pending();
      expect(moved.targetId).to.equal(9);
      window.serverApi.getGroupConfiguration = async () => ({ [other]: true });
      expect(await offline.send(moved)).to.equal("closed");
      expect(offline.pending()).to.eql([moved]);
      expect(writes).to.eql([]);
      window.serverApi.getGroupConfiguration = async () => ({ [permission]: true });
      expect(await offline.send(moved)).to.equal("sent");
      expect(writes).to.eql([["/api/pending/points/9", body]]);
      expect(offline.pending()).to.be.empty;
    });
  }

  it("keeps a hidden downvote pending and rechecks after the group enables it again", async () => {
    let hidden = true;
    window.serverApi.getGroupConfiguration = async () => ({ hideDownVoteForPost: hidden, canVote: true });
    let writes = 0;
    window.fetch = async url => {
      if (String(url).endsWith("/isloggedin")) return Response.json(user());
      writes++;
      return Response.json(vote(43, -1));
    };
    expect(await offline.save({ ...pending, groupId: 8, body: JSON.stringify({ post_id: 43, value: -1 }) }, account)).to.be.true;
    const [saved] = offline.pending();
    expect(await offline.send(saved)).to.equal("closed");
    expect(writes).to.equal(0);
    expect(offline.pending()).to.eql([saved]);
    hidden = false;
    expect(await offline.send(saved)).to.equal("sent");
    expect(writes).to.equal(1);
  });

  it("does not write or replace the draft if membership cannot be verified or the account changes", async () => {
    window.serverApi = new YpServerApi();
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.equal(true);
    const [item] = offline.pending();
    const writes: string[] = [];
    let change = () => {};
    for (const response of [new Response(null, { status: 503 }), Response.json({ id: 43, group_id: 8 }, { status: 429 }),
      Response.json({ id: 43 }), Response.json({ id: 44, group_id: 8 }), Response.json({ id: 43, group_id: 0 }),
      Response.json({ id: 43, group_id: 8, Group: { id: 9 } }), Response.json({ error: true, id: 43, group_id: 8 })]) {
      window.fetch = async url => {
        if (String(url).endsWith("/isloggedin")) return Response.json(user());
        if (url === "/api/posts/43") {
          change();
          return response.clone();
        }
        writes.push(String(url));
        return Response.json(vote());
      };
      expect(await offline.send(item)).to.equal("failed");
      expect(offline.pending()).to.eql([item]);
    }
    change = () => { window.appUser.user = user(322); };
    expect(await offline.send(item)).to.equal("account");
    window.appUser.user = user();
    expect(offline.pending()).to.eql([item]);
    change = () => localStorage.setItem(item.key, JSON.stringify({ ...item, revision: "other-tab" }));
    expect(await offline.send(item)).to.equal("changed");
    expect(offline.pending()[0].revision).to.equal("other-tab");
    expect(writes).to.be.empty;
  });

  it("binds every replay to the reviewed owner and restores only the rejected revision", async () => {
    const actions: YpPendingAction[] = [
      { kind: "post", targetId: 8, method: "POST", summary: "Idea", body: "name=Idea" },
      { kind: "point", targetId: 8, method: "POST", summary: "Argument",
        body: JSON.stringify({ postId: 43, value: 1, content: "Argument" }) },
      { ...pending, groupId: 8 },
      { ...pending, groupId: 8, method: "DELETE" },
    ];
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true, canAddNewPosts: true });
    for (const action of actions) {
      expect(await offline.save(action, account)).to.equal(true);
      const [item] = offline.pending();
      let replace = false;
      const calls: string[] = [];
      window.fetch = async (url, init) => {
        if (String(url).endsWith("/isloggedin")) return Response.json({
          id: account, Endorsements: action.method === "DELETE" ? [vote().endorsement] : [],
        });
        calls.push(`${init?.method} ${url} ${new Headers(init?.headers).get("X-YP-Pending-Owner")}`);
        if (replace) localStorage.setItem(item.key, JSON.stringify({ ...item, revision: "newer" }));
        return Response.json({ code: "PENDING_OWNER_MISMATCH" }, { status: 412 });
      };
      const path = action.kind === "vote" ? "posts/43/endorse" : action.kind + "s/8";
      expect(await offline.send(item)).to.equal("account");
      expect(calls).to.eql([`${item.method} /api/pending/${path} ${account}`]);
      expect(offline.pending()).to.eql([item]);
      const uncertain = { ...item, status: "unconfirmed" as const };
      localStorage.setItem(item.key, JSON.stringify(uncertain));
      expect(await offline.send(uncertain)).to.equal("account");
      expect(offline.pending()).to.eql([uncertain]);
      replace = true;
      expect(await offline.send(uncertain)).to.equal("account");
      expect(offline.pending()).to.eql([{ ...item, revision: "newer" }]);
      clearPending();
    }
  });

  it("waits for an explicit send, validates the owner, and retains the exact payload after HTTP errors", async () => {
    const el = await actions();
    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    const calls: RequestInit[] = [];
    let session = account;
    window.fetch = async (url, options) => {
      if (String(url).endsWith("/isloggedin")) {
        expect(options?.cache).to.equal("no-store");
        return Response.json({ id: session });
      }
      if (url === "/api/groups/8/configuration") return Response.json({ canVote: true });
      expect(url).to.equal("/api/pending/posts/43/endorse");
      calls.push(options!);
      return calls.length === 1 ? new Response(null, { status: 503 }) : Response.json(vote());
    };
    setOnline(false);
    await el.generateEndorsement(1);
    expect(offline.pending()).to.have.length(1);
    expect(el.isEndorsed).to.be.false;
    expect(el.hideVoteCount).to.be.true;
    setOnline(true);
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new CustomEvent("yp-logged-in", { detail: window.appUser.user }));
    await ui.updateComplete;
    expect(calls).to.have.length(0);
    const shadow = ui.shadowRoot!;
    shadow.querySelector<HTMLButtonElement>(".review")!.click();
    expect(shadow.querySelector("dialog")?.open).to.be.true;
    session = 322;
    const send = () => shadow.querySelector<HTMLButtonElement>("li button")!.click();
    send();
    await waitUntil(() => shadow.textContent!.includes("pendingAccount"));
    expect(calls).to.have.length(0);
    session = account;
    send();
    await waitUntil(() => shadow.textContent!.includes("pendingFailure"));
    expect(offline.pending()[0].status).to.equal("unconfirmed");
    expect(JSON.parse(String(calls[0].body))).to.eql({ post_id: 43, value: 1, testId: "abc" });
    send();
    send();
    // The draft disappears before the replay releases this account's vote lock.
    await waitUntil(() => offline.pending().length === 0 && !el.votingStateDisabled);
    expect(calls).to.have.length(2);
    expect(calls[1].body).to.equal(calls[0].body);
    expect(el.isEndorsed).to.be.true;
    expect(el.post.counter_endorsements_up).to.equal(5);
  });

  it("rechecks the group vote allowance even after navigating away and retains blocked work", async () => {
    const first = idea(), second = idea(44);
    first.Group.configuration.maxNumberOfGroupVotes = second.Group.configuration.maxNumberOfGroupVotes = 1;
    setOnline(false);
    await (await actions(first)).generateEndorsement(1);
    await (await actions(second)).generateEndorsement(1);
    setOnline(true);
    const [a, b] = offline.pending();
    expect(a.groupVoteLimit).to.equal(1);
    window.serverApi.getGroupConfiguration = async () => second.Group.configuration;
    let writes = 0;
    window.fetch = async (url, options) => {
      if (String(url).endsWith("/isloggedin")) return Response.json({ id: account });
      writes++;
      const action = JSON.parse(String(options!.body));
      return Response.json(vote(action.post_id));
    };
    expect(await offline.send(a)).to.equal("sent");
    expect(await offline.send(b)).to.equal("limit");
    expect(offline.pending()).to.eql([b]);
    window.appUser.groupCurrentVoteCountIndex[8] = 0;
    window.fetch = async () => Response.json({ id: account, Endorsements: [
      { ...vote().endorsement, Post: { group_id: 8 } },
    ] });
    expect(await offline.send(b)).to.equal("limit");
    window.appGlobals.currentGroup = second.Group;
    second.Group.configuration.canVote = false;
    expect(await offline.send(b)).to.equal("closed");
    expect(writes).to.equal(1);
    expect(offline.pending()).to.eql([b]);
  });

  it("uses fresh group settings for a queued vote when limits change or are removed", async () => {
    const calls: (RequestCache | undefined)[] = [];
    let settings: Record<string, unknown> = { canVote: true, maxNumberOfGroupVotes: "1" };
    let writes = 0;
    window.fetch = async (url, options) => {
      if (String(url).endsWith("/isloggedin")) return Response.json({ id: account, Endorsements: [
        { ...vote(44).endorsement, Post: { group_id: 8 } },
      ] });
      if (url === "/api/groups/8/configuration") {
        calls.push(options?.cache);
        return Response.json(settings);
      }
      writes++;
      return Response.json(vote());
    };
    expect(await offline.save({ ...pending, groupId: 8, groupVoteLimit: 3 }, account)).to.equal(true);
    const [item] = offline.pending();
    expect(await offline.send(item)).to.equal("limit");
    settings = { canVote: false, maxNumberOfGroupVotes: null };
    expect(await offline.send(item)).to.equal("closed");
    expect(writes).to.equal(0);
    expect(offline.pending()).to.eql([item]);
    // A removed limit takes precedence over both the displayed and saved one.
    const group = idea().Group;
    group.configuration.maxNumberOfGroupVotes = 1;
    window.appGlobals.currentGroup = group;
    expect(await offline.save({ ...pending, groupId: 8, groupVoteLimit: 1 }, account)).to.equal(true);
    settings = { canVote: true, maxNumberOfGroupVotes: null };
    expect(await offline.send(offline.pending()[0])).to.equal("sent");
    expect(writes).to.equal(1);
    expect(calls).to.eql(["no-store", "no-store", "no-store"]);
    expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(2);
  });

  for (const method of ["POST", "DELETE"] as const) {
    it(`requires explicit voting permission before a pending ${method} can be sent`, async () => {
      const writes: string[] = [];
      const existing = method === "DELETE" ? [{ ...vote().endorsement, group_id: 8 }] : [];
      window.fetch = async (url, init) => {
        if (String(url).endsWith("/isloggedin")) return Response.json({ id: account, Endorsements: existing });
        writes.push(init!.method!);
        return Response.json(vote(43, method === "POST" ? 1 : 0));
      };
      expect(await offline.save({ ...pending, groupId: 8, method }, account)).to.equal(true);
      const [item] = offline.pending();
      for (const settings of [{}, { canVote: null }, { canVote: "true" }, { canVote: 1 }, { canVote: false }]) {
        window.serverApi.getGroupConfiguration = async () => settings;
        expect(await offline.send(item)).to.equal("closed");
        expect(writes).to.be.empty;
        expect(offline.pending()).to.eql([item]);
      }
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
      expect(await offline.send(item)).to.equal("sent");
      expect(writes).to.eql([method]);
      expect(offline.pending()).to.be.empty;
    });
  }

  it("keeps the exact vote pending when group settings cannot be verified", async () => {
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.equal(true);
    const [item] = offline.pending();
    let writes = 0;
    for (const response of [new Response(null, { status: 503 }), Response.json({}, { status: 429 }),
      new Response(null, { status: 204 }), Response.json({ error: "unavailable" }),
      Response.json({ canVote: true, maxNumberOfGroupVotes: "invalid" })]) {
      window.fetch = async url => {
        if (String(url).endsWith("/isloggedin")) return Response.json(user());
        if (url === "/api/groups/8/configuration") return response;
        writes++;
        return Response.json(vote());
      };
      expect(await offline.send(item)).to.equal("failed");
      expect(offline.pending()).to.eql([item]);
    }
    expect(writes).to.equal(0);
  });

  it("checks the account and reviewed version again after the group settings arrive", async () => {
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.equal(true);
    const [item] = offline.pending();
    let writes = 0;
    let change: () => void;
    window.fetch = async url => {
      if (String(url).endsWith("/isloggedin")) return Response.json(user());
      if (url === "/api/groups/8/configuration") {
        change();
        return Response.json({});
      }
      writes++;
      return Response.json(vote());
    };
    change = () => { window.appUser.user = user(322); };
    expect(await offline.send(item)).to.equal("account");
    window.appUser.user = user();
    expect(offline.pending()).to.eql([item]);
    change = () => localStorage.setItem(item.key, JSON.stringify({ ...item, revision: "other-tab" }));
    expect(await offline.send(item)).to.equal("changed");
    expect(offline.pending()[0].revision).to.equal("other-tab");
    expect(writes).to.equal(0);
  });

  it("blocks a new downvote at the limit but allows a switch and either undo", async () => {
    const post = idea();
    post.Group.configuration.maxNumberOfGroupVotes = 1;
    const el = await actions(post);
    setOnline(false);
    await el.generateEndorsement(-1);
    setOnline(true);
    const [down] = offline.pending();
    window.serverApi.getGroupConfiguration = async () => post.Group.configuration;
    const other = { ...vote(44).endorsement, group_id: 8 };
    let sessionVotes = [other];
    const methods: string[] = [];
    window.fetch = async (url, init) => {
      if (String(url).endsWith("/isloggedin")) return Response.json({ id: account, Endorsements: sessionVotes });
      methods.push(init!.method!);
      return Response.json({ ...vote(43, init!.method === "DELETE" ? 0 : -1),
        oldEndorsementValue: sessionVotes.find(item => item.post_id === 43)?.value });
    };
    expect(await offline.send(down)).to.equal("limit");
    expect(offline.pending()).to.eql([down]);
    expect(methods).to.be.empty;
    expect(el.shadowRoot!.querySelector(".down-vote-icon")!.hasAttribute("disabled")).to.equal(true);
    sessionVotes = [{ ...vote().endorsement, group_id: 8 }];
    expect(await offline.send(down)).to.equal("sent");
    expect(el.isOpposed).to.equal(true);
    for (const value of [-1, 1]) {
      sessionVotes = [{ ...vote(43, value).endorsement, group_id: 8 }];
      if (value < 0) sessionVotes.push(other);
      expect(await offline.save({ ...pending, groupId: 8, groupVoteLimit: 1, method: "DELETE",
        body: JSON.stringify({ post_id: 43, value }) }, account)).to.equal(true);
      expect(await offline.send(offline.pending()[0])).to.equal("sent");
      expect(el.endorseValue).to.equal(0);
    }
    expect(methods).to.eql(["POST", "DELETE", "DELETE"]);
  });

  it("uses known votes if the session returns only an ID", async () => {
    const down = { ...pending, groupId: 8, groupVoteLimit: 1,
      body: JSON.stringify({ post_id: 43, value: -1 }) };
    window.appUser.updateEndorsementForPost(44, { ...vote(44).endorsement, group_id: 8 });
    expect(await offline.save(down, account)).to.equal(true);
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true, maxNumberOfGroupVotes: 1 });
    let writes = 0;
    window.fetch = async url => {
      if (String(url).endsWith("/isloggedin")) return Response.json({ id: account });
      writes++;
      return Response.json({ ...vote(43, -1), oldEndorsementValue: 1 });
    };
    const [item] = offline.pending();
    expect(await offline.send(item)).to.equal("limit");
    expect(writes).to.equal(0);
    window.appUser.updateEndorsementForPost(44, { ...vote(44, 0).endorsement, group_id: 8 });
    window.appUser.updateEndorsementForPost(43, { ...vote().endorsement, group_id: 8 });
    expect(await offline.send(item)).to.equal("sent");
    expect(writes).to.equal(1);
    expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(0);
  });

  it("counts a saved vote and undo once in the offscreen sorted row and each selected or cached copy", async () => {
    const cache = window.appGlobals.cache = new YpCache();
    const original = idea(), row = idea(), selected = idea(), other = idea(44);
    const request = { urlWithoutOffset: "/api/groups/8/posts/top", nextOffset: 2 };
    cache.addPostsToCache([original]);
    cache.addPostsToCache([other, row]);
    cache.setCurrentPostListForGroup(8, [other, row], request);
    cache.cachedPostItem = selected;
    row.counter_endorsements_up = 9;
    selected.counter_endorsements_up = 7;
    const serverCounts = [12, 15]; // Two other votes arrive between the send and undo.
    window.serverApi.getPost = async id => ({ ...idea(id), counter_endorsements_up: serverCounts.shift()! });
    window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
    window.serverApi.isloggedin = async () => window.appUser.user;
    window.fetch = async (_, init) => Response.json(init?.method === "DELETE"
      ? { ...vote(43, 0), oldEndorsementValue: 1 } : vote());
    const totals = () => [original, row, selected, other].map(post => post.counter_endorsements_up);
    expect(await offline.save({ ...pending, groupId: 8 }, account)).to.be.true;
    expect(await offline.send(offline.pending()[0])).to.equal("sent");
    expect(totals()).to.eql([13, 13, 13, 4]);
    expect(cache.getPostFromCache(43)).to.equal(original);
    expect(cache.getCurrentPostListRequestForGroup(8)).to.equal(request);
    const controls = await actions(row);
    expect(controls.isEndorsed).to.be.true;

    // When the same object is selected, in the list and mounted, count it once.
    cache.cachedPostItem = row;
    expect(await offline.save({ ...pending, method: "DELETE", groupId: 8 }, account)).to.be.true;
    expect(await offline.send(offline.pending()[0])).to.equal("sent");
    expect(totals()).to.eql([14, 14, 13, 4]);
    expect(serverCounts).to.be.empty;
    expect(controls.isEndorsed).to.be.false;
  });

  for (const scenario of ["already refreshed", "older replacement", "failed refresh", "changed user"]) {
    it(`reconciles replaced and in-place vote totals after a delayed replay (${scenario})`, async () => {
      const cache = window.appGlobals.cache = new YpCache();
      const original = idea(), selected = idea(), other = idea(44);
      cache.addPostsToCache([original]);
      cache.cachedPostItem = selected;
      const controls = await actions(original);
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true });
      window.serverApi.isloggedin = async () => user();
      const reads: number[] = [];
      window.serverApi.getPost = async (id, fresh) => {
        expect(fresh).to.be.true;
        reads.push(id);
        if (reads.length === 1) return idea(id);
        if (scenario === "failed refresh") throw new Error("Read failed after vote");
        if (scenario === "changed user") window.appUser.user = user(account + 1);
        return { ...idea(id), counter_endorsements_up: 7, counter_endorsements_down: 3 };
      };
      let reply!: (response: Response) => void;
      let writes = 0;
      window.fetch = () => new Promise(resolve => { writes++; reply = resolve; });
      expect(await offline.save({ ...pending, groupId: 8 }, account)).to.be.true;
      const sending = offline.send(offline.pending()[0]);
      await waitUntil(() => !!reply);
      selected.counter_endorsements_up = 5;
      const row = idea();
      row.counter_points = 17;
      row.counter_endorsements_up = scenario === "older replacement" ? 4 : 5;
      const request = { urlWithoutOffset: "/api/groups/8/posts/newest", nextOffset: 2 };
      cache.setCurrentPostListForGroup(8, [row, other], request);
      reply(Response.json(vote()));
      expect(await sending).to.equal("sent");
      expect(writes).to.equal(1);
      expect(reads).to.eql([43, 43]);
      const refreshed = scenario !== "failed refresh" && scenario !== "changed user";
      for (const copy of [original, selected, row]) {
        expect([copy.counter_endorsements_up, copy.counter_endorsements_down]).to.eql(refreshed ? [7, 3] : [5, 1]);
      }
      expect(cache.getCurrentPostListRequestForGroup(8)).to.equal(request);
      expect(row.counter_points).to.equal(17);
      expect(other.counter_endorsements_up).to.equal(4);
      expect(controls.isEndorsed).to.be.true;
      expect(offline.pending()).to.be.empty;
    });
  }

  for (const recorded of [false, true]) {
    it(`refreshes other tabs' endorsements when a pending vote is ${recorded ? "already recorded" : "confirmed"}`, async () => {
      const third = idea(45);
      third.Group.configuration.maxNumberOfGroupVotes = 2;
      const controls = await actions(third);
      const first = await actions();
      const second = await actions(idea(44));
      const appUser = window.appUser;
      appUser.updateEndorsementForPost(46, { ...vote(46).endorsement, group_id: 9 });
      const previousRatings = appUser.ratingPostsIndex;
      const other = { ...vote(44).endorsement, Post: { group_id: 8 } };
      // A recorded vote may only identify the post. The reviewed item still knows its group.
      const current = vote().endorsement;
      window.serverApi.getPost = async id => ({ ...idea(id), counter_endorsements_up: recorded ? 8 : 4 });
      expect(await offline.save({ ...pending, groupId: 8, groupVoteLimit: 2 }, account)).to.equal(true);
      window.serverApi.getGroupConfiguration = async () => ({ canVote: true, maxNumberOfGroupVotes: 2 });
      let writes = 0;
      window.fetch = async url => {
        if (String(url).endsWith("/isloggedin")) {
          return Response.json({ id: account, Endorsements: recorded ? [current, other] : [other] });
        }
        writes++;
        return Response.json(vote());
      };
      expect(await offline.send(offline.pending()[0])).to.equal(recorded ? "recorded" : "sent");
      expect(writes).to.equal(recorded ? 0 : 1);
      expect(appUser.groupCurrentVoteCountIndex[8]).to.equal(2);
      expect(appUser.groupCurrentVoteCountIndex[9] ?? 0).to.equal(0);
      expect(appUser.endorsementPostsIndex[46]).to.equal(undefined);
      expect(appUser.user!.Endorsements?.map(item => item.post_id).sort()).to.eql([43, 44]);
      expect(appUser.ratingPostsIndex).to.equal(previousRatings);
      expect(first.isEndorsed && second.isEndorsed).to.equal(true);
      expect(first.post.counter_endorsements_up).to.equal(recorded ? 8 : 5);
      expect(controls.votingStateDisabled).to.equal(true);
      await controls.generateEndorsement(1);
      expect(writes).to.equal(recorded ? 0 : 1);
    });
  }

  it("keeps a live vote confirmed while a queued idea waits for its session check", async () => {
    const appUser = window.appUser;
    appUser.updateEndorsementForPost(46, { ...vote(46).endorsement, group_id: 8 });
    const voting = await actions(idea(44));
    const other = idea(47);
    other.Group.configuration.maxNumberOfGroupVotes = 3;
    const controls = await actions(other);
    expect(offline.save({ kind: "post", method: "POST", targetId: 8,
      body: "name=New", summary: "New" }, account)).to.equal(true);
    let reply!: (response: Response) => void;
    window.fetch = async url => {
      if (String(url).endsWith("/isloggedin")) return new Promise(resolve => { reply = resolve; });
      if (url === "/api/groups/8/configuration") return Response.json({});
      if (String(url).endsWith("/44/endorse")) return Response.json(vote(44));
      return Response.json({ id: 45, group_id: 8, user_id: account, newEndorsement: vote(45).endorsement });
    };
    const sending = offline.send(offline.pending()[0]);
    await waitUntil(() => !!reply);
    await voting.generateEndorsement(1);
    expect(voting.isEndorsed).to.equal(true);
    // Another tab removed 46 and added 43 before the still-pending response.
    reply(Response.json({ id: account, Endorsements: [{ ...vote(43).endorsement, group_id: 8 }] }));
    expect(await sending).to.equal("sent");
    expect(voting.isEndorsed).to.equal(true);
    expect(appUser.user!.Endorsements!.map(v => v.post_id).sort()).to.eql([43, 44, 45]);
    expect(appUser.groupCurrentVoteCountIndex[8]).to.equal(3);
    expect(controls.votingStateDisabled).to.equal(true);
  });

  for (const value of [0, -1]) {
    it(`keeps an online ${value ? "switch" : "undo"} when a pending vote in another group receives an older session`, async () => {
      const appUser = window.appUser;
      const previous = { ...vote(44).endorsement, group_id: 8 };
      appUser.updateEndorsementForPost(44, previous);
      const voting = await actions(idea(44));
      window.serverApi.getPost = async id => ({ ...idea(id), group_id: 9, Group: { ...idea().Group, id: 9 } });
      expect(await offline.save({ ...pending, groupId: 9 }, account)).to.equal(true);
      let reply!: (response: Response) => void;
      window.fetch = async url => {
        if (String(url).endsWith("/isloggedin")) return new Promise(resolve => { reply = resolve; });
        if (url === "/api/groups/9/configuration") return Response.json({ canVote: true });
        return Response.json(String(url).endsWith("/44/endorse")
          ? { ...vote(44, value), oldEndorsementValue: 1 } : vote());
      };
      const sending = offline.send(offline.pending()[0]);
      await waitUntil(() => !!reply);
      await voting.generateEndorsement(value || 1);
      expect(voting.endorseValue).to.equal(value);
      reply(Response.json({ id: account, Endorsements: [previous] }));
      expect(await sending).to.equal("sent");
      expect(voting.endorseValue).to.equal(value);
      expect(appUser.endorsementPostsIndex[44]?.value ?? 0).to.equal(value);
      expect(appUser.groupCurrentVoteCountIndex[8] ?? 0).to.equal(0);
      expect(appUser.groupCurrentVoteCountIndex[9]).to.equal(1);
    });
  }

  it("reconciles already removed votes without using a different account's session", async () => {
    const el = await actions();
    window.appUser.updateEndorsementForPost(43, { ...vote().endorsement, group_id: 8 });
    expect(await offline.save({ ...pending, method: "DELETE", groupId: 8 }, account)).to.equal(true);
    window.serverApi.getGroupConfiguration = async () => ({});
    const [item] = offline.pending();
    window.fetch = async () => Response.json(user(322));
    expect(await offline.send(item)).to.equal("account");
    expect(el.isEndorsed).to.equal(true);
    window.fetch = async () => Response.json(user());
    expect(await offline.send(item)).to.equal("recorded");
    expect(el.isEndorsed).to.equal(false);
    expect(window.appUser.groupCurrentVoteCountIndex[8] ?? 0).to.equal(0);
    expect(window.appUser.endorsementPostsIndex[43]).to.equal(undefined);
  });

  it("indexes the author's pending idea endorsement without incrementing its counters", async () => {
    window.serverApi.getGroupConfiguration = async () => ({});
    const created = { ...idea(), user_id: account, newEndorsement: vote().endorsement };
    created.counter_endorsements_up = 1;
    const other = idea(45);
    other.Group.configuration.maxNumberOfGroupVotes = 2;
    window.appGlobals.cache = { postItemsCache: { 43: created } } as unknown as typeof window.appGlobals.cache;
    const author = await actions(created);
    const controls = await actions(other);
    window.fetch = async url => String(url).endsWith("/isloggedin")
      ? Response.json({ id: account, Endorsements: [{ ...vote(44).endorsement, Post: { group_id: 8 } }] })
      : Response.json(created);
    expect(offline.save({ kind: "post", targetId: 8, method: "POST", body: "name=New", summary: "New" }, account)).to.equal(true);
    expect(await offline.send(offline.pending()[0])).to.equal("sent");
    expect(offline.pending()).to.be.empty;
    expect(created.counter_endorsements_up).to.equal(1);
    expect(author.isEndorsed).to.equal(true);
    expect(window.appUser.endorsementPostsIndex[43].value).to.equal(1);
    expect(window.appUser.groupCurrentVoteCountIndex[8]).to.equal(2);
    expect(controls.votingStateDisabled).to.equal(true);
  });

  it("never credits another account's endorsement on an otherwise successful post", async () => {
    window.serverApi.getGroupConfiguration = async () => ({});
    const result = { id: 43, group_id: 8, newEndorsement: { ...vote().endorsement, user_id: account + 1 } };
    window.fetch = async url => Response.json(String(url).endsWith("/isloggedin") ? user() : result);
    expect(offline.save({ kind: "post", targetId: 8, method: "POST", body: "name=New", summary: "New" }, account)).to.equal(true);
    expect(await offline.send(offline.pending()[0])).to.equal("sent");
    expect(window.appUser.endorsementPostsIndex).to.eql({});
    expect(offline.pending()).to.be.empty;
  });

  it("avoids resending a vote that a fresh session confirms and protects a newer choice", async () => {
    let requests = 0;
    window.fetch = async () => {
      requests++;
      return Response.json({ id: account, Endorsements: [vote().endorsement] });
    };
    expect(await offline.save(pending, account)).to.be.true;
    expect(await offline.send(offline.pending()[0])).to.equal("recorded");
    expect(await offline.save({ ...pending, method: "DELETE", body: JSON.stringify({ post_id: 43, value: -1 }) }, account)).to.be.true;
    expect(await offline.send(offline.pending()[0])).to.equal("changed");
    expect(requests).to.equal(2);
    expect(offline.pending()).to.have.length(1);
  });

  it("isolates accounts and legacy data, and never stores generic POST requests", async () => {
    localStorage.setItem("yp-send-later-test", JSON.stringify({ url: "/api/login", method: "POST" }));
    localStorage.setItem("yp-pending-v2-321-corrupt", "{");
    expect(offline.pending()).to.have.length(0);
    setOnline(false);
    expect(await window.serverApi.submitForm("/users/login", "POST", {}, "password=test")
      .catch(error => error.message)).to.equal("offline");
    expect(offline.pending()).to.have.length(0);
    expect(await offline.save({ ...pending, targetId: -1 }, account)).to.be.false;
    expect(await offline.save(pending, account)).to.be.true;
    const original = offline.pending()[0];
    window.appUser.user = user(322);
    expect(offline.pending()).to.have.length(0);
    setOnline(true);
    let calls = 0;
    window.fetch = async () => { calls++; return Response.json({}); };
    expect(await offline.send(original)).to.equal("changed");
    expect(await offline.discard(original)).to.be.false;
    window.appUser.user = user();
    expect(offline.pending()).to.have.length(1);
    expect(await offline.save({ ...pending, body: JSON.stringify({ post_id: 43, value: -1 }) }, account)).to.be.true;
    expect(await offline.send(original)).to.equal("changed");
    expect(calls).to.equal(0);
    expect(offline.pending()).to.have.length(1);
    expect(await offline.discard(offline.pending()[0])).to.be.true;
    expect(localStorage.getItem("yp-send-later-test")).to.be.a("string");
  });

  it("keeps a replacement vote when the earlier version was marked for discard", async () => {
    const el = await actions();
    const ui = await fixture<YpBaseElement>(html`<yp-pending-submissions></yp-pending-submissions>`);
    const shadow = ui.shadowRoot!;
    setOnline(false);
    await el.generateEndorsement(1);
    await ui.updateComplete;
    expect(el.shadowRoot!.textContent).to.include("pendingSaved");
    shadow.querySelector<HTMLButtonElement>(".review")!.click();
    const discard = () => shadow.querySelector<HTMLButtonElement>("li button.secondary")!.click();
    discard();
    await ui.updateComplete;
    expect(shadow.textContent).to.include("pendingConfirmDiscard");
    expect(await offline.save({ ...pending, body: JSON.stringify({ post_id: 43, value: -1 }) }, account)).to.be.true;
    await ui.updateComplete;
    expect(shadow.textContent).not.to.include("pendingConfirmDiscard");
    discard();
    await ui.updateComplete;
    expect(offline.pending()).to.have.length(1);
    discard();
    await waitUntil(() => offline.pending().length === 0);
    await ui.updateComplete;
    expect(offline.pending()).to.have.length(0);
    expect(el.shadowRoot!.textContent).not.to.include("pendingSaved");
  });

  it("retains unconfirmed attempts and rejects stale retries and mismatched replies", async () => {
    window.serverApi.getGroupConfiguration = async () => ({});
    const point: YpPendingAction = { kind: "point", targetId: 8, method: "POST",
      body: JSON.stringify({ postId: 43, value: 1, content: "My point" }), summary: "My point" };
    expect(offline.save(point, account)).to.be.true;
    const replies = [{ id: 45, group_id: 9 }, { id: 45, post_id: 44 }, { id: 45, user_id: 322 },
      { id: 45, group_id: 8, post_id: 43, user_id: account }];
    window.fetch = async (url) => String(url).endsWith("/isloggedin")
      ? Response.json(user()) : Response.json(replies.shift());
    expect(await offline.send(offline.pending()[0])).to.equal("failed");
    const earlier = offline.pending()[0];
    expect(await offline.send(earlier)).to.equal("failed");
    expect(await offline.send(earlier)).to.equal("changed");
    expect(replies).to.have.length(2);
    expect(await offline.send(offline.pending()[0])).to.equal("failed");
    expect(await offline.send(offline.pending()[0])).to.equal("sent");
    expect(offline.pending()).to.have.length(0);
  });

  it("preserves points and URL-encoded ideas after unconfirmed or rejected replies", async () => {
    window.serverApi.getGroupConfiguration = async () => ({});
    const body = "name=100%25%20trees&description=green%20%26%20blue";
    const point = JSON.stringify({ postId: 43, content: "Helpful & safe", value: 1 });
    for (const [kind, content] of [["post", body], ["point", point]] as const) {
      expect(offline.save({ kind, targetId: 8, method: "POST", body: content, summary: kind }, account)).to.be.true;
      const replies = [new Response("<html>Sign in</html>"), Response.json({ error: true }), Response.json({ id: 48 })];
      window.fetch = async (url, options) => {
        if (String(url).endsWith("/isloggedin")) return Response.json(user());
        expect(url).to.equal("/api/pending/" + kind + "s/8");
        expect(options!.body).to.equal(content);
        expect(new Headers(options!.headers).get("content-type")).to.equal(
          kind === "post" ? "application/x-www-form-urlencoded" : "application/json"
        );
        return replies.shift()!;
      };
      expect(await offline.send(offline.pending()[0])).to.equal("failed");
      expect(await offline.send(offline.pending()[0])).to.equal("failed");
      expect(await offline.send(offline.pending()[0])).to.equal("sent");
      expect(offline.pending()).to.have.length(0);
    }
  });
});

it("fires one error on the submitting form and preserves input across retries", async () => {
  const forms = await fixture<HTMLElement>(html`<div>
    <yp-form><form action="/posts/8" method="POST"><input name="name" value="A & B" /></form></yp-form>
    <yp-form><form action="/posts/9" method="POST"></form></yp-form>
  </div>`);
  const [first, second] = forms.querySelectorAll<YpForm>("yp-form");
  const errors: unknown[] = [];
  first.addEventListener("yp-form-error", event => errors.push((event as CustomEvent).detail));
  second.addEventListener("yp-form-error", () => errors.push("wrong"));
  window.fetch = async () => Response.json({ message: "Slow down" }, { status: 429 });
  await first.submit();
  expect(errors).to.eql([{}]);
  expect(first.querySelector("input")!.value).to.equal("A & B");
  setOnline(false);
  await first.submit();
  expect(errors[1]).to.eql({ offline: true });
});

class LifetimeProbe extends YpBaseElement {
  changes = 0;
  mediaChanges = 0;
  override connectedCallback() {
    super.connectedCallback();
    this.installMediaQueryWatcher("(min-width: 31px)", () => { this.mediaChanges++; });
  }
  override _largeFont() { this.changes++; }
}
customElements.define("yp-test-lifetime", LifetimeProbe);

it("releases document and media listeners over five detach and reattach cycles", () => {
  const original = window.matchMedia;
  const media = Object.assign(new EventTarget(), { matches: true }) as MediaQueryList;
  window.matchMedia = () => media;
  const el = new LifetimeProbe();
  const dispatch = () => {
    document.dispatchEvent(new CustomEvent("yp-large-font"));
    media.dispatchEvent(new MediaQueryListEvent("change", { matches: true }));
  };
  try {
    for (let i = 0; i < 5; i++) {
      document.body.append(el);
      dispatch();
      el.remove();
      dispatch();
    }
    expect(el.changes).to.equal(5);
    expect(el.mediaChanges).to.equal(10);
  } finally {
    el.remove();
    window.matchMedia = original;
  }
});
