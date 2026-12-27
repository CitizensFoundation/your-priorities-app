import { expect, fixture, fixtureCleanup } from "@open-wc/testing/pure";
import { html } from "lit";
import { YpAdminConfigBase } from "../../src/admin/yp-admin-config-base.js";
import { YpServerApi } from "../../src/common/YpServerApi.js";
import { YpForm } from "../../src/common/yp-form.js";

class AdminSaveProbe extends YpAdminConfigBase {
  refreshes = 0;
  followUps = 0;
  override setupConfigTabs() { return []; }
  override renderHeader() { return html``; }
  override renderHiddenInputs() { return html``; }
  override _updateEmojiBindings() {}
  override sendUpdateCollectionEvents() { this.refreshes++; }
  override afterSave() { this.followUps++; }
  override render() {
    return html`
      <yp-form id="form"><form action="/groups/5" method="PUT">
        <input name="name" required value="Updated name">
      </form></yp-form>
      ${this.renderSaveButton()}
    `;
  }
}
customElements.define("yp-test-admin-save", AdminSaveProbe);

const originalFetch = window.fetch;
function online(value: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
}

beforeEach(() => {
  online(true);
  window.appGlobals = {
    locale: "en", theme: {}, i18nTranslation: { t: (key: string) => key },
  } as unknown as typeof window.appGlobals;
  window.serverApi = new YpServerApi();
});
afterEach(() => {
  fixtureCleanup();
  Reflect.deleteProperty(navigator, "onLine");
  window.fetch = originalFetch;
});

it("returns a positive form result only for a confirmed submission", async () => {
  expect(await new YpForm().submit()).to.equal(false);
  const form = await fixture<YpForm>(html`
    <yp-form><form method="POST"><input name="name" required></form></yp-form>`);
  const events: string[] = [];
  for (const type of ["yp-form-invalid", "yp-form-error", "yp-form-response"]) {
    form.addEventListener(type, () => events.push(type));
  }
  expect(await form.submit()).to.equal(false);
  form.querySelector("input")!.value = "A new idea";
  expect(await form.submit()).to.equal(false);
  form.querySelector("form")!.setAttribute("action", "/posts/5");
  window.fetch = async () => Response.json({ message: "Missing post" });
  expect(await form.submit()).to.equal(false);
  window.fetch = async () => Response.json({ id: 99 });
  expect(await form.submit()).to.equal(true);
  expect(events).to.eql(["yp-form-invalid", "yp-form-error", "yp-form-error", "yp-form-response"]);
});

it("retains admin edits and skips collection refresh and follow-up saves until a successful retry", async () => {
  const admin = await fixture<AdminSaveProbe>(new AdminSaveProbe());
  admin.configChanged = true;
  const save = () => admin._save(new CustomEvent("save"));
  const spinner = admin.shadowRoot!.querySelector<HTMLElement>("#spinner")!;
  const errors: string[] = [];
  admin.addEventListener("yp-error", event => errors.push((event as CustomEvent).detail));
  const failed = [
    async () => { throw new TypeError("connection lost"); },
    async () => new Response(null, { status: 503 }),
    async () => Response.json({ error: true }),
    async () => Response.json({ isError: true }),
  ];
  online(false);
  await save();
  expect([admin.refreshes, admin.followUps]).to.eql([0, 0]);
  online(true);
  for (const response of failed) {
    window.fetch = response;
    await save();
    expect([admin.refreshes, admin.followUps]).to.eql([0, 0]);
    expect(admin.configChanged).to.equal(true);
    expect(spinner.hidden).to.equal(true);
  }
  expect(errors).to.eql(["youAreOfflineCantSend", ...failed.map(() => "submissionFailed")]);
  let body: BodyInit | null | undefined;
  window.fetch = async (_, init) => {
    body = init?.body;
    return new Response(null, { status: 204 });
  };
  await save();
  expect(body).to.equal("name=Updated%20name");
  expect(admin.configChanged).to.equal(false);
  expect([admin.refreshes, admin.followUps]).to.eql([1, 1]);
  expect(spinner.hidden).to.equal(true);
});

it("keeps the original save active during a duplicate click", async () => {
  const admin = await fixture<AdminSaveProbe>(new AdminSaveProbe());
  admin.configChanged = true;
  const form = admin.shadowRoot!.querySelector<YpForm>("#form")!;
  let release!: (response: Response) => void;
  let requests = 0;
  window.fetch = () => { requests++; return new Promise(resolve => { release = resolve; }); };
  const saving = admin._save(new CustomEvent("save"));
  await admin._save(new CustomEvent("save"));
  expect(await form.submit()).to.equal(false);
  expect(requests).to.equal(1);
  expect(admin.shadowRoot!.querySelector(".saveButton")!.hasAttribute("disabled")).to.equal(true);
  expect(admin.shadowRoot!.querySelector<HTMLElement>("#spinner")!.hidden).to.equal(false);
  expect([admin.refreshes, admin.followUps]).to.eql([0, 0]);
  release(Response.json({ id: 5 }));
  await saving;
  expect([admin.refreshes, admin.followUps]).to.eql([1, 1]);
});
