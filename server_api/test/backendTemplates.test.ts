import assert from "node:assert/strict";
import { test } from "node:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import Backend from "i18next-fs-backend";
import { completed } from "../src/utils/callback.js";
import i18n from "../src/services/utils/i18n.js";
import { emailWorker } from "../src/services/workers/email.js";
import type { EmailJob } from "../src/services/workers/jobTypes.js";
import { renderEmail } from "../src/services/engine/notifications/emails_utils.js";
import { transportOptions } from "../src/services/engine/notifications/mailTransport.js";
import { mailSender } from "../src/services/engine/notifications/mailSender.js";

delete process.env.AIRBRAKE_PROJECT_ID;
await i18n.use(Backend).init({
  lng: "en",
  fallbackLng: "en",
  partialBundledLanguages: true,
  backend: {
    loadPath: join(
      import.meta.dirname,
      "../src/services/locales/{{lng}}/translation.json",
    ),
  },
  resources: {
    en: {
      translation: {
        hello: "Good morning",
        notification: { email: { dear: "Dear" } },
      },
    },
    is: {
      translation: {
        hello: "Góðan dag",
        notification: { email: { dear: "Kæri" } },
      },
    },
  },
});
const message: EmailJob = {
  template: "point_news_story",
  user: { id: 11, email: "person@example.invalid", name: "Pat" },
  domain: {
    domain_name: "example.invalid",
    id: 3,
    name: "Domain",
    default_locale: "en",
  },
  community: { hostname: "town", id: 10, name: "Town", default_locale: "is" },
  post: { id: 20, user_id: 8, name: "New idea", description: "Ready" },
  point: { id: 24, content: "New <item>\nNext", Community: { id: 10 } },
  activity: { id: 34, type: "activity.point.new" },
  subject: { translateToken: "hello", contentName: "Topic" },
  sender_name: "Alex",
  token: "one-use",
  emailContents: "Summary",
  bulkStatusUpdateId: 1,
  emailHeader: "Changes",
  emailFooter: "Thank you",
  content: "Report",
  header: "Headline",
};
test("every bundled notification template renders both parts", async () => {
  const templates = await readdir(
    new URL("../src/services/email_templates/notifications/", import.meta.url),
    { withFileTypes: true },
  );
  const dirs = templates.filter((item) => item.isDirectory());
  assert.equal(dirs.length, 12);
  for (const { name: template } of dirs) {
    const result = await renderEmail({ ...message, template }, {});
    assert.ok(String(result.html ?? "").trim(), template + " HTML");
    assert.ok(String(result.text ?? "").trim(), template + " text");
    assert.doesNotMatch(String(result.text), /<(html|body|a href)/i, template);
    assert.doesNotMatch(String(result.html), /\/undefined\b/, template);
  }
});
test("previously queued bulk emails render without either optional field", async () => {
  const { emailHeader, emailFooter, ...job } = message;
  const result = await renderEmail(
    { ...job, template: "bulk_status_update" },
    {},
  );
  for (const part of [result.html, result.text]) {
    assert.match(String(part), /\/user\/11\/status_update\/1/);
    assert.doesNotMatch(String(part), /undefined/);
  }
});
test("concurrent renders isolate user, community, and domain languages", async () => {
  const [a, b, c] = await Promise.all([
    renderEmail(message, {}),
    renderEmail(
      { ...message, user: { ...message.user, default_locale: "en" } },
      {},
    ),
    renderEmail(
      { ...message, community: null, subject: "hello" },
      { DEFAULT_HOSTNAME: "fallback" },
    ),
  ]);
  assert.equal(a.subject, "Góðan dag: Topic");
  assert.match(String(a.text), /Kæri Pat/);
  assert.equal(b.subject, "Good morning: Topic");
  assert.match(String(b.text), /Dear Pat/);
  assert.equal(c.subject, "Good morning");
  assert.match(String(c.text), /fallback.example.invalid/);
  assert.equal(message.point?.Post, undefined);
  assert.equal(i18n.language, "en");
});
test("concurrent emails wait for the recipient's first locale load without switching languages", async () => {
  assert.equal(i18n.hasResourceBundle("de", "translation"), false);
  const [first, second, finnish] = await Promise.all(
    ["de", "de", "fi"].map((locale) =>
      renderEmail(
        {
          ...message,
          user: { ...message.user, default_locale: locale },
          subject: "notification.email.postNew",
        },
        {},
      ),
    ),
  );
  for (const mail of [first, second]) {
    assert.equal(mail.subject, "Neue Idee");
    assert.match(String(mail.text), /Liebe\/r Pat/);
    assert.match(String(mail.html), /Liebe\/r/);
  }
  assert.equal(finnish.subject, "Uusi idea");
  assert.match(String(finnish.text), /Hei Pat/);
  assert.equal(i18n.language, "en");
});
test("templates resolve community point links and preserve supplied message parts", async () => {
  const html = await renderEmail(
    { ...message, post: null, renderedText: "Ready" },
    {},
  );
  assert.match(String(html.html), /\/community\/10\/news\/34/);
  assert.match(String(html.html), /New &lt;item&gt;<br>Next/);
  assert.equal(html.text, "Ready");
  const text = await renderEmail(
    { ...message, template: "password_recovery", renderedHtml: "Preformatted" },
    {},
  );
  assert.equal(text.html, "Preformatted");
  assert.match(String(text.text), /reset_password\/one-use/);
  const both = await renderEmail(
    {
      ...message,
      template: "",
      renderedHtml: "<p>Hello</p>",
      renderedText: "Hello",
    },
    {},
  );
  assert.equal(both.text, "Hello");
  await assert.rejects(
    renderEmail({ ...message, template: "../not-a-template" }, {}),
    /Invalid email template/,
  );
  await assert.rejects(
    renderEmail({ ...message, domain: null }, {}),
    /Missing email domain/,
  );
});
test("transport selection and sender overrides require no network connections", async () => {
  const smtp = { SMTP_SERVER: "relay.invalid", SMTP_PORT: "2525" };
  const gmail = {
    ...smtp,
    GMAIL_ADDRESS: "admin@example.invalid",
    GMAIL_CLIENT_ID: "test",
    GMAIL_PRIVATE_KEY: "a\\nb",
  };
  assert.equal(transportOptions({}), undefined);
  assert.partialDeepStrictEqual(transportOptions(smtp), {
    host: "relay.invalid",
    port: 2525,
    tls: { rejectUnauthorized: true },
  });
  assert.partialDeepStrictEqual(transportOptions(gmail), {
    host: "smtp.gmail.com",
    auth: { privateKey: "a\nb" },
  });
  assert.equal(
    transportOptions({ ...gmail, SENDGRID_API_KEY: "example" })?.host,
    "smtp.sendgrid.net",
  );
  const env = {
    ADMIN_EMAIL_BCC: "person@example.invalid",
    EMAIL_FROM: "me@example.invalid",
  };
  const branded = await renderEmail(
    { ...message, domain: { domain_name: "parliament.scot" } },
    env,
  );
  assert.equal(branded.replyTo, "engage@parliament.scot");
  assert.equal(branded.bcc, undefined);
  assert.match(String(branded.text), /engage.parliament.scot/);
  assert.equal(
    mailSender("parliament.scot.example.invalid", env).headers.from,
    env.EMAIL_FROM,
  );
  assert.equal(
    mailSender("example.invalid", {
      EMAIL_CONFIG_FROM_NAME: "App",
      EMAIL_CONFIG_FROM_ADDRESS: "sign@example.invalid",
      EMAIL_CONFIG_URL: "https://example.invalid",
    }).headers.from,
    "sign@example.invalid",
  );
});
test("the worker ignores anonymous and multi-recipient addresses and propagates transport errors once", async () => {
  // Keep address and transport checks independent of a discussion's DB state.
  const job = {
    ...message,
    template: "password_changed",
    post: null,
    point: null,
  };
  const deliveries: unknown[] = [];
  const sender = emailWorker(() => ({
    sendMail: async (options) => deliveries.push(options),
  }));
  for (const email of [
    "user_anonymous@citizens.is",
    "a@test,b@test",
    "a@test\nBcc:b@test",
    "valid@example.invalid",
  ]) {
    await completed((done) =>
      sender.process({ ...job, user: { id: 11, email } }, done),
    );
  }
  assert.equal(deliveries.length, 1);
  assert.partialDeepStrictEqual(deliveries[0], { to: "valid@example.invalid" });
  const failure = emailWorker(() => ({
    sendMail: async () => {
      throw new Error("relay down");
    },
  }));
  await assert.rejects(
    completed((done) => failure.process(job, done)),
    /relay down/,
  );
});
