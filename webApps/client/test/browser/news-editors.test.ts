import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import { YpTestHelpers } from "../../src/common/test/setup-app.js";
import type { YpPointNewsStoryEdit } from "../../src/yp-point/yp-point-news-story-edit.js";
import type { YpPointCommentEdit } from "../../src/yp-point/yp-point-comment-edit.js";
import "../../src/yp-point/yp-point-news-story-edit.js";
import "../../src/yp-point/yp-point-comment-edit.js";

const online = (value: boolean) => Object.defineProperty(navigator, "onLine", { configurable: true, value });
const content = "Please add a safer crossing.";
const messages: string[] = [];
const onToast = (event: Event) => messages.push((event as CustomEvent).detail.text);

describe("News and comment submissions", () => {
  let original: typeof fetch;
  before(async () => {
    YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
    original = window.fetch;
  });
  beforeEach(() => {
    window.appUser.user = YpTestHelpers.getUser();
    window.appUser.getBrowserFingerprintData = async () => ({ pointBaseId: "test" });
    messages.length = 0;
    document.addEventListener("yp-open-toast", onToast);
  });
  afterEach(() => {
    document.removeEventListener("yp-open-toast", onToast);
    Reflect.deleteProperty(navigator, "onLine");
    window.fetch = original;
  });

  for (const [target, url] of [
    ["group", "/api/groups/8/news_story"],
    ["post", "/api/groups/8/post/news_story"],
    ["community", "/api/communities/3/news_story"],
    ["domain", "/api/domains/1/news_story"],
    ["point", "/api/points/4/comment"],
    ["image", "/api/images/5/comment"],
  ] as const) {
    const comment = target === "point" || target === "image";
    const success = () => target === "group" ? Response.json({ point_id: 63 }) : new Response("OK");
    async function compose() {
      const editor = comment
        ? await fixture<YpPointCommentEdit>(html`<yp-point-comment-edit
            .point=${target === "point" ? { id: 4 } : undefined}
            .image=${target === "image" ? { id: 5 } : undefined}></yp-point-comment-edit>`)
        : await fixture<YpPointNewsStoryEdit>(html`<yp-point-news-story-edit
            .groupId=${target === "group" ? 8 : undefined}
            .postId=${target === "post" ? 43 : undefined}
            .postGroupId=${target === "post" ? 8 : undefined}
            .communityId=${target === "community" ? 3 : undefined}
            .domainId=${target === "domain" ? 1 : undefined}></yp-point-news-story-edit>`);
      const input = editor.$$("md-outlined-text-field") as HTMLInputElement;
      const button = editor.$$("md-filled-button") as HTMLButtonElement;
      const type = (text: string) => {
        input.value = text;
        input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      };
      type(content);
      await editor.updateComplete;
      let refreshes = 0;
      editor.addEventListener("refresh", () => refreshes++);
      const send = () => "_sendComment" in editor ? editor._sendComment() : editor._sendStory();
      return { editor, input, button, type, send, refreshes: () => refreshes };
    }

    it(`keeps a failed ${target} draft and refreshes only after an explicit confirmed retry`, async () => {
      const { editor, input, button, send, refreshes } = await compose();
      const requests: { url: string; text: string }[] = [];
      let respond = success;
      window.fetch = async (path, init) => {
        const payload = JSON.parse(String(init?.body));
        requests.push({ url: String(path), text: payload[comment ? "comment" : "point"].content });
        return respond();
      };
      online(false);
      await send();
      await editor.updateComplete;
      expect(messages).to.eql([editor.t("youAreOfflineCantSend")]);
      expect(requests).to.be.empty;
      expect(input.value).to.equal(content);
      expect(button.disabled).to.be.false;
      online(true);
      for (const failure of [
        () => { throw new TypeError("connection lost"); },
        () => new Response(null, { status: 503 }),
        () => new Response("<html>Sign in</html>", { headers: { "Content-Type": "text/html" } }),
        () => Response.json({ isError: true }),
      ]) {
        respond = failure;
        await send();
        await editor.updateComplete;
        expect(input.value).to.equal(content);
        expect(button.disabled).to.be.false;
        expect(messages.at(-1)).to.equal(editor.t("submissionFailed"));
        expect(refreshes()).to.equal(0);
      }
      expect(messages).to.have.length(5);
      respond = success;
      button.click();
      await waitUntil(() => refreshes() === 1);
      expect(input.value).to.equal("");
      expect(requests).to.eql(Array(5).fill({ url, text: content }));
    });

    if (target !== "point" && target !== "group") continue;

    it(`keeps the ${target} draft on reconnect but clears it for a different destination or user`, async () => {
      const { editor, input, send, type } = await compose();
      const parent = editor.parentNode!;
      online(false);
      await send();
      editor.remove();
      parent.appendChild(editor);
      await editor.updateComplete;
      expect(input.value).to.equal(content);
      if ("_sendComment" in editor) editor.point = { id: 8 } as YpPointData;
      else editor.groupId = 9;
      await editor.updateComplete;
      expect(input.value).to.equal("");
      type("Private draft");
      window.appUser.user = { ...YpTestHelpers.getUser(), id: 42 };
      editor.fireGlobal("yp-logged-in", window.appUser.user);
      await editor.updateComplete;
      expect(input.value).to.equal("");
    });

    it(`recovers from fingerprint failure and blocks duplicate ${target} sends without losing newer text`, async () => {
      const { editor, input, button, type, send, refreshes } = await compose();
      const fingerprint = window.appUser.getBrowserFingerprintData;
      window.appUser.getBrowserFingerprintData = async () => { throw new Error("unavailable"); };
      await send();
      await editor.updateComplete;
      expect(input.value).to.equal(content);
      expect(button.disabled).to.be.false;
      expect(messages).to.eql([editor.t("submissionFailed")]);
      window.appUser.getBrowserFingerprintData = fingerprint;
      let writes = 0;
      let finish!: (response: Response) => void;
      const held = new Promise<Response>(resolve => { finish = resolve; });
      window.fetch = async () => { writes++; return held; };
      const sending = send();
      try {
        await waitUntil(() => writes > 0);
        expect(button.disabled).to.be.true;
        type("Another draft");
        await editor.updateComplete;
        button.click();
        expect(button.disabled).to.be.true;
      } finally {
        finish(success());
        await sending;
      }
      await editor.updateComplete;
      expect(writes).to.equal(1);
      expect(refreshes()).to.equal(1);
      expect(input.value).to.equal("Another draft");
      expect(button.disabled).to.be.false;
    });
  }
});
