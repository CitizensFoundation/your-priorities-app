"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");

const emailsUtilsPath = path.resolve(
  __dirname,
  "../services/engine/notifications/emails_utils.cjs",
);

const loadEmailsUtils = ({ logger, redisConnection, queue, models, mailTransport }) => {
  const source = fs.readFileSync(emailsUtilsPath, "utf8");
  const module = { exports: {} };
  const baseRequire = Module.createRequire(emailsUtilsPath);

  const mockedRequire = (request) => {
    switch (request) {
      case "../../../utils/logger.cjs":
        return logger;
      case "../../utils/redisConnection.cjs":
        return redisConnection;
      case "../../workers/queue.cjs":
        return queue;
      case "../../../models/index.cjs":
        return models;
      case "nodemailer":
        return {
          createTransport() {
            return mailTransport || {
              verify(callback) {
                if (callback) {
                  callback(null, true);
                }
              },
            };
          },
        };
      case "../../utils/i18n.cjs":
        return {
          changeLanguage(locale, callback) { callback(); },
          t(value) {
            return value;
          },
        };
      default:
        return baseRequire(request);
    }
  };

  const wrapped = Module.wrap(source);
  const compiled = vm.runInThisContext(wrapped, {
    filename: emailsUtilsPath,
  });

  compiled(
    module.exports,
    mockedRequire,
    module,
    emailsUtilsPath,
    path.dirname(emailsUtilsPath),
  );

  return module.exports;
};

test("filterNotificationForDelivery falls back to delivery when Redis suppression lookup fails", async () => {
  const queuedEmails = [];
  const redisSetExCalls = [];
  const warnings = [];

  const emailsUtils = loadEmailsUtils({
    logger: {
      info() {},
      error() {},
      warn(message, metadata) {
        warnings.push({ message, metadata });
      },
    },
    redisConnection: {
      async get() {
        throw new Error("redis down");
      },
      setEx(...args) {
        redisSetExCalls.push(args);
      },
    },
    queue: {
      add(...args) {
        queuedEmails.push(args);
      },
    },
    models: {
      AcNotification: {
        METHOD_MUTED: "muted",
        FREQUENCY_AS_IT_HAPPENS: "as_it_happens",
      },
    },
  });

  const group = {
    name: "visible-group",
    async hasGroupAdmins() {
      return false;
    },
  };

  const user = {
    id: 42,
    email: "person@example.com",
    notifications_settings: {
      point_activity: {
        method: "email",
        frequency: "as_it_happens",
      },
    },
  };

  const notification = {
    from_notification_setting: "point_activity",
    AcActivities: [
      {
        Domain: { id: 1 },
        Community: null,
        Group: group,
        Point: {
          Group: group,
        },
        Post: null,
      },
    ],
  };

  await new Promise((resolve, reject) => {
    emailsUtils.filterNotificationForDelivery(
      notification,
      user,
      "point_activity",
      "A subject",
      (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      },
    );
  });

  assert.equal(warnings.length, 1);
  assert.equal(
    warnings[0].message,
    "Redis suppression lookup failed, continuing delivery",
  );
  assert.equal(warnings[0].metadata.userId, 42);
  assert.equal(queuedEmails.length, 1);
  assert.equal(queuedEmails[0][0], "send-one-email");
  assert.equal(redisSetExCalls.length, 1);
});

test("recovery mail sends the link only to its recipient and keeps it out of failure logs", async (t) => {
  const saved = { SENDGRID_API_KEY: process.env.SENDGRID_API_KEY, ADMIN_EMAIL_BCC: process.env.ADMIN_EMAIL_BCC,
    YP_PASSWORD_RECOVERY_ORIGIN: process.env.YP_PASSWORD_RECOVERY_ORIGIN };
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  process.env.SENDGRID_API_KEY = "fixture";
  process.env.ADMIN_EMAIL_BCC = "admin@example.test";
  delete process.env.YP_PASSWORD_RECOVERY_ORIGIN;
  const logs = [];
  const logger = Object.fromEntries(["info", "warn", "error"].map(level => [level, (...args) => logs.push(args)]));
  const token = "test-bearer-should-only-appear-in-mail";
  const deliveries = [];
  let fail = false;
  const mailTransport = { sendMail(message, callback) {
    deliveries.push(message);
    callback(fail ? new Error(token) : null, { message: token });
  }};
  const emails = loadEmailsUtils({ logger, mailTransport });
  const send = () => new Promise((resolve, reject) => emails.sendOneEmail({
    token, user: { id: 1, name: "Test", email: "user@example.test" }, template: "password_recovery",
    domain: { name: "Test", domain_name: "example.test" }, community: { hostname: "app" },
    renderedHtml: "unused fixture", renderedText: "unused fixture",
    subject: { translateToken: "notification.email.password_recovery" },
  }, error => error ? reject(error) : resolve()));
  await assert.rejects(send(), /approved HTTPS origin/);
  assert.equal(deliveries.length, 0);
  process.env.YP_PASSWORD_RECOVERY_ORIGIN = "https://approved.example";
  await send();
  assert.equal(deliveries[0].to, "user@example.test");
  assert.equal(deliveries[0].bcc, null);
  for (const part of ["html", "text"]) {
    assert.ok(deliveries[0][part].includes("https://approved.example/user/reset_password/#" + token));
    assert.ok(!deliveries[0][part].includes("app.example.test/user/reset_password/"));
  }
  fail = true;
  await assert.rejects(send(), /Password recovery mail failed/);
  assert.equal(JSON.stringify(logs).includes(token), false);
});
