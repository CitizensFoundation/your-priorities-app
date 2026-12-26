import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { globSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { after, test } from "node:test";
import toJson, { modelToJson } from "../src/utils/to_json.js";
import { isValidDbId } from "../src/utils/is_valid_db_id.js";
import parseDomain from "../src/utils/parse_domain.js";
import truncate from "../src/services/utils/truncate_text.js";
import { normalizeRedisUrl } from "../src/utils/redisUrl.js";
import { getFingerprintDataFromBody } from "../src/utils/fingerprint_data.js";
import { requireUser } from "../src/httpTypes.js";
import { pathToFileURL } from "node:url";
import { registerWorkers } from "../src/services/workers/registry.js";
import {
  robotsTxt,
  botsWithJavascript,
  isBadBot,
  isCustomBot,
} from "../src/bot_control.js";
import { normalizeImageGenerationProfileOptions } from "../src/services/llms/imageGeneration/imageModelConfig.js";
import type { Request, RequestHandler, Response } from "express";
import { Sequelize, type Model, type ModelStatic } from "sequelize";

// This file runs in its own test process. Never sync a developer database, send
// errors to Airbrake, or initialize the web app's HTML cache while loading routers.
for (const name of [
  "FORCE_DB_SYNC",
  "FORCE_DB_INDEX_SYNC",
  "AIRBRAKE_PROJECT_ID",
  "PS_TEMP_AGENTS_FABRIC_GROUP_API_KEY",
  "REDIS_WORKER_URL",
  "REDIS_URL",
])
  delete process.env[name];
Object.assign(process.env, {
  NODE_ENV: "test",
  SKIP_INDEX_HTML_CACHE: "1",
  WINSTON_LOG_LEVEL: "none",
  S3_BUCKET: "offline-tests",
  AWS_EC2_METADATA_DISABLED: "true",
});

const src = resolve(import.meta.dirname, "../src");
const { default: models } = await import("../src/models/index.cjs");
const { default: auth } = await import("../src/authorization.cjs");
after(() => models.sequelize.close());

function checkFixture(name: string, lines: string[]) {
  const file = new URL("./fixtures/backend/" + name + ".txt", import.meta.url);
  assert.deepEqual(lines, readFileSync(file, "utf8").trimEnd().split("\n"));
}

test("model factories register the same tables, associations and foreign keys", () => {
  const entries = Object.entries(models).filter(
    ([name]) => name !== "sequelize" && name !== "Sequelize",
  ) as [string, ModelStatic<Model>][];
  const lines: string[] = [];
  for (const [name, model] of entries.sort(([a], [b]) =>
    a.localeCompare(b, "en"),
  )) {
    lines.push(name + " " + model.tableName);
    for (const alias of Object.keys(model.associations).sort()) {
      const a = model.associations[alias];
      lines.push(
        "  " +
          [alias, a.associationType, a.target.name, a.foreignKey].join(" "),
      );
    }
  }
  checkFixture("models", lines);
});

test("an independent registry defines the same columns without touching the app connection", async () => {
  const { registerModels } = await import("../src/models/registry.js");
  const connection = new Sequelize({ dialect: "postgres", logging: false });
  try {
    const isolated = registerModels(connection);
    assert.notEqual(isolated.User, models.User);
    assert.equal(isolated.User.sequelize, connection);
    assert.equal(models.User.sequelize, models.sequelize);
    const columns = Object.entries(isolated).map(([name, model]) => {
      const fields = (model as ModelStatic<Model>).rawAttributes;
      return (
        name +
        " " +
        Object.keys(fields)
          .sort()
          .map((key) => {
            const { field, type, allowNull } = fields[key];
            const column = field === key ? key : key + "=" + field;
            return (
              column +
              ":" +
              (typeof type === "string" ? type : type.key) +
              (allowNull === false ? "!" : "")
            );
          })
          .join(", ")
      );
    });
    checkFixture("columns", columns);
  } finally {
    await connection.close();
  }
});

interface RouteLayer {
  route: {
    path: string;
    methods: Record<string, boolean>;
    stack: { handle: RequestHandler }[];
  };
}

test("Express routes retain their order, permissions and middleware count", async (ctx) => {
  const guards = new Map<RequestHandler, string>([
    [auth.isLoggedIn, "login"],
    [auth.isLoggedInNoAnonymousCheck, "login-including-anonymous"],
  ]);
  const can = auth.can.bind(auth);
  ctx.mock.method(auth, "can", (...actions: string[]) => {
    const guard = can(...actions);
    guards.set(guard, actions.join("|"));
    return guard;
  });
  const lines: string[] = [];
  const files = globSync("{controllers,services/controllers}/*.{cjs,cts,ts}", {
    cwd: src,
  });
  for (const file of files.sort()) {
    if (file.endsWith(".d.ts")) continue;
    const module = await import(pathToFileURL(resolve(src, file)).href);
    const router =
      basename(file) === "allOurIdeas.ts"
        ? new module.AllOurIdeasController(new Map()).router
        : module.default;
    lines.push(file.replace(/\.\w+$/, ""));
    for (const { route } of router.stack as unknown as RouteLayer[]) {
      const handlers = route.stack.map(
        ({ handle }) => guards.get(handle) ?? "-",
      );
      lines.push(
        "  " +
          [
            Object.keys(route.methods).join("|").toUpperCase(),
            route.path,
            ...handlers,
          ].join(" "),
      );
    }
  }
  checkFixture("routes", lines);

  // Exercise the actual route declarations without starting the paid agent services.
  const { Router } = await import("express");
  const { registerAssistantRoutes } =
    await import("../src/agents/controllers/assistants/routes.js");
  const { registerAgentRoutes } =
    await import("../src/agents/controllers/policySynth/routes.js");
  const { registerSubscriptionRoutes, registerSecureSubscriptionRoutes } =
    await import("../src/agents/controllers/subscriptions/routes.js");
  const agentLines: string[] = [];
  function record<T extends object>(
    label: string,
    register: (router: import("express").Router, actions: T) => void,
  ) {
    const router = Router();
    const handlers = new Proxy(
      {},
      {
        get(_target, key) {
          const handler: RequestHandler = () => {
            throw Error("Unexpected request during registration");
          };
          guards.set(handler, String(key));
          return handler;
        },
      },
    );
    register(router, new Proxy({}, { get: () => handlers }) as T);
    agentLines.push(label);
    for (const { route } of router.stack as unknown as RouteLayer[]) {
      const handlers = route.stack.map(
        ({ handle }) => guards.get(handle) ?? handle.name,
      );
      agentLines.push(
        "  " +
          [
            Object.keys(route.methods).join("|").toUpperCase(),
            route.path,
            ...handlers,
          ].join(" "),
      );
    }
  }
  record("assistantsController", registerAssistantRoutes);
  record("policySynthAgents", registerAgentRoutes);
  // The app does not mount subscriptions. Its three action names have never
  // been registered with authorized. Record only their declarations and fail
  // closed if a test accidentally invokes one of these placeholder guards.
  ctx.mock.method(auth, "can", (...actions: string[]) => {
    const guard: RequestHandler = () => {
      throw new Error("Inactive subscription route");
    };
    guards.set(guard, actions.join("|"));
    return guard;
  });
  record("agentSubscriptionController", registerSubscriptionRoutes);
  record(
    "agentSubscriptionController secure",
    registerSecureSubscriptionRoutes,
  );
  checkFixture("agent-routes", agentLines);
});

test("worker job names and concurrency stay compatible with existing queues", async () => {
  const jobs: string[] = [];
  const noop = () => {};
  await registerWorkers(
    {
      process(name, concurrency) {
        jobs.push(name + " " + concurrency);
      },
    },
    {
      "send-one-email": noop,
      "process-notification-delivery": noop,
      "process-activity": noop,
      "delayed-job": noop,
      "process-notification-news-feed": noop,
      "process-bulk-status-update": noop,
      "process-deletion": noop,
      "process-anonymization": noop,
      "process-voice-to-text": noop,
      "process-moderation": noop,
      "process-similarities": noop,
      "process-fraud-action": noop,
      "process-reports": noop,
      "process-marketing": noop,
    },
    async () => {
      assert.equal(jobs.length, 14);
      return noop;
    },
  );
  checkFixture("workers", jobs);
});

test("queues preserve Redis selection, priority and callback behavior", async () => {
  const { jobOptions, queueOptions, wrapProcessor } =
    await import("../src/services/workers/queue.js");
  const settings = queueOptions({
    REDIS_WORKER_URL: "rediss://alice:secret@localhost:6380",
    REDIS_URL: "redis://ignored",
    MAIN_WORKER_QUEUE_NAME: "worker",
    MAIN_QUEUE_NAME: "other",
  });
  assert.equal(settings.prefix, "worker");
  assert.equal(settings.connection.host, "localhost");
  assert.equal(settings.connection.port, 6380);
  assert.equal(settings.connection.username, "alice");
  assert.ok(settings.connection.tls);
  assert.deepEqual(jobOptions(), {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
    priority: 1000,
  });
  assert.deepEqual(
    (["now", "critical", "high", "medium", "low"] as const).map(
      (p) => jobOptions(p).priority,
    ),
    [1, 5, 100, 1000, 10000],
  );
  assert.equal(jobOptions({ priority: "high" }).priority, 1000);
  assert.equal(jobOptions("high", { delay: 30 }).delay, 30);
  const processor = wrapProcessor((job: number, done) => done(null, job + 1));
  assert.equal(await processor(4), 5);
  await assert.rejects(
    wrapProcessor((_, done) => done(new Error("callback failed")))({}),
    /callback failed/,
  );
  await assert.rejects(
    wrapProcessor(async () => {
      throw new Error("async failed");
    })({}),
    /async failed/,
  );
});

test("the runtime JavaScript inventory cannot grow during the port", () => {
  const legacy = globSync("**/*.{js,cjs}", {
    cwd: src,
    exclude: [
      "**/old/**",
      "**/scripts/**",
      "tests/**",
      "deleteUnwantedDeclerations.cjs",
    ],
  });
  assert.ok(legacy.length <= 27, "Runtime JavaScript files: " + legacy.length);
});

type Actor = "guest" | "anonymous" | "outsider" | "member" | "admin" | "owner";
function request(actor: Actor, url: string) {
  return Object.assign(new EventEmitter(), {
    originalUrl: "/api/" + url,
    headers: {},
    user:
      actor === "guest"
        ? undefined
        : {
            id: actor === "owner" ? 1 : 2,
            profile_data: { isAnonymousUser: actor === "anonymous" },
          },
    isAuthenticated: () => actor !== "guest",
  }) as unknown as Request;
}

async function allowed(action: string, req: Request) {
  return new Promise<boolean>((resolve, reject) => {
    auth.can(action)(req, {} as Response, (error?: unknown) => {
      if (!error) resolve(true);
      else if (error instanceof auth.UnauthorizedError) resolve(false);
      else reject(error);
    });
  });
}

for (const actor of [
  "guest",
  "anonymous",
  "outsider",
  "member",
  "admin",
  "owner",
] as const) {
  test(
    "private community and group permissions for " + actor,
    { timeout: 3000 },
    async (ctx) => {
      const admin = actor === "admin" || actor === "owner";
      const member = admin || actor === "member";
      const Community = {
        user_id: 1,
        access: 2,
        configuration: {},
        hasCommunityUsers: async () => actor === "member",
        hasCommunityAdmins: async () => actor === "admin",
      };
      const group = {
        user_id: 1,
        access: 2,
        configuration: {},
        Community,
        hasGroupUsers: async () => actor === "member",
        hasGroupAdmins: async () => actor === "admin",
      };
      ctx.mock.method(models.Community, "findOne", async () => Community);
      ctx.mock.method(models.Group, "findOne", async () => group);
      for (const [action, url, expected] of [
        ["view community", "communities/5", member],
        ["edit community", "communities/5", admin],
        ["create group", "groups/5", member],
        ["view group", "groups/8", member],
        ["edit group", "groups/8", admin],
        ["create post", "posts/8", member],
      ] as const) {
        assert.equal(
          await allowed(action, request(actor, url)),
          expected,
          action,
        );
      }
    },
  );
}

test(
  "public viewing, anonymous participation and missing records",
  { timeout: 3000 },
  async (ctx) => {
    const group = {
      user_id: 1,
      access: 0,
      Community: { access: 0 },
      configuration: { allowAnonymousUsers: false },
    };
    ctx.mock.method(models.Group, "findOne", async () => group);
    assert(await allowed("view group", request("guest", "groups/8")));
    assert.equal(
      await allowed("create post", request("guest", "posts/8")),
      false,
    );
    assert.equal(
      await allowed("create post", request("anonymous", "posts/8")),
      false,
    );
    group.configuration.allowAnonymousUsers = true;
    assert(await allowed("create post", request("anonymous", "posts/8")));
    ctx.mock.method(models.Community, "findOne", async () => null);
    assert.equal(
      await allowed("view community", request("admin", "communities/5")),
      false,
    );
  },
);

test("bot classification and host-specific robots directives", () => {
  assert.ok(isBadBot("zgrab/1.0"));
  assert.equal(isBadBot("Mozilla/5.0"), false);
  assert.ok(botsWithJavascript("Chrome-Lighthouse"));
  assert.ok(isCustomBot("Twitterbot"));
  assert.match(
    robotsTxt({ hostname: "example.test" }),
    /Sitemap: https:\/\/example\.test\/sitemap\.xml/,
  );
});

test("unknown image profiles do not inherit object properties", () => {
  const result = normalizeImageGenerationProfileOptions(
    "constructor",
    "regularAiImage",
    "logo",
  );
  assert.match(result.error ?? "", /Unsupported image generation profile/);
});

test("handlers that require a user reject a missing session before using its id", () => {
  const statuses: number[] = [];
  const res = {
    sendStatus(code: number) {
      statuses.push(code);
    },
  } as Response;
  assert.equal(requireUser({} as Request, res), false);
  assert.equal(requireUser({ user: { id: 1 } } as Request, res), true);
  assert.deepEqual(statuses, [401]);
});

test("API and worker logs retain their respective serialization policies", () => {
  const raw = { id: 42 };
  const model = {
    toJSON() {
      return raw;
    },
  };
  assert.equal(toJson(model), raw);
  assert.equal(modelToJson(model), raw);
  assert.equal(toJson(raw), raw);
  assert.equal(modelToJson(raw), null);
  assert.equal(toJson(undefined), null);
  assert.equal(modelToJson(undefined), null);
});

test("link parsing, notification truncation and fingerprint fallbacks stay compatible", () => {
  assert.deepEqual(parseDomain("one.two.example.org"), {
    domain: "example",
    tld: "org",
    subdomain: "one.two",
  });
  assert.equal(isValidDbId("24-title"), true);
  assert.equal(isValidDbId("24.2"), false);
  assert.equal(isValidDbId("0"), false);
  assert.equal(truncate("one two three", 5), "one...");
  assert.equal(truncate("one two three", 5, true, "…"), "one t…");
  assert.deepEqual(
    getFingerprintDataFromBody(
      { fpBaseId: "NULL", fpValCode: " ab ", fpConf: "x" },
      "fp",
    ),
    {
      browserId: "ab",
      browserFingerprint: "ab",
      browserFingerprintConfidence: 0,
    },
  );
  assert.equal(
    normalizeRedisUrl("redis://h:pass@localhost"),
    "redis://:pass@localhost",
  );
  assert.equal(
    normalizeRedisUrl("redis://alice:pass@localhost"),
    "redis://alice:pass@localhost",
  );
});

test(
  "translation locale aliases and unsupported language fallback settle without a network call",
  { timeout: 3000 },
  async (ctx) => {
    const cache = models.AcTranslationCache;
    assert.deepEqual(
      ["zh_CN", "zh-TW", "sr-latin", "es_ES", "en-GB"].map(cache.fixUpLanguage),
      ["zh-CN", "zh-TW", "sr-Latn", "es", "en"],
    );
    const oldKey = process.env.OPENAI_API_KEY;
    const previousLanguages = cache.ypLanguages;
    const { YpLanguages } = await import("../src/utils/ypLanguages.js");
    cache.ypLanguages = class extends YpLanguages {
      static override get isoCodesNotInGoogleTranslate() {
        return ["test"];
      }
    };
    process.env.OPENAI_API_KEY = "offline";
    ctx.after(() => {
      cache.ypLanguages = previousLanguages;
      if (oldKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = oldKey;
    });
    const fallback = ctx.mock.method(
      cache,
      "getSurveyTranslationsFromLlmFallback",
      async () => [["translated"], {}],
    );
    assert.deepEqual(
      await cache.getSurveyTranslationsFromGoogle(["original"], "test"),
      [["translated"], {}],
    );
    assert.deepEqual(fallback.mock.calls[0].arguments, [["original"], "test"]);
    assert.equal(
      await cache.getContentToTranslate(
        { query: { textType: "pointContent" } },
        { PointRevisions: [{ content: "old" }, { content: "new" }] },
      ),
      "new",
    );
    assert.equal(
      await cache.getContentToTranslate(
        { query: { textType: "domainWelcomeHtml" } },
        {
          configuration: {
            welcomeHtmlInsteadOfCommunitiesList: "x<AOI_SITE_STATS>y",
          },
        },
      ),
      "xy",
    );
  },
);

// Exercise every registered action against the same synthetic relationships.
// The fixture records allowed actions from the pre-port middleware.
test(
  "authorization decisions for all 36 API actions",
  { timeout: 10000 },
  async (ctx) => {
    const paths: Record<string, string> = {
      "edit domain": "domains/1",
      "edit organization": "organizations/1",
      "edit community": "communities/1",
      "edit group": "groups/1",
      "edit post": "posts/1",
      "send status change": "posts/1",
      "edit user": "users/1",
      "edit category": "categories/1",
      "edit point": "points/1",
      "delete point": "points/1",
      "edit bulkStatusUpdate": "bulk_status_updates/1",
      "edit community marketing": "communities/1",
      "edit group marketing": "groups/1",
      "view organization": "organizations/1",
      "view domain": "domains/1",
      "view community": "communities/1",
      "view group": "groups/1",
      "add to group": "groups/1",
      "view post": "posts/1",
      "view category": "categories/1",
      "view point": "points/1",
      "add to point": "points/1",
      "view image": "images/1",
      "vote on post": "posts/1",
      "vote on point": "points/1",
      "rate post": "posts/1",
      "add post user images": "posts/1",
      "create domainOrganization": "organizations/1",
      "create communityOrganization": "organizations/1",
      "create community": "communities/1",
      "create group": "groups/1",
      "create post": "posts/1",
      "create media": "posts/1",
      "create category": "categories/1",
      "create point": "points/1",
      "create bulkStatusUpdate": "bulk_status_updates/1",
    };
    let access = 2;
    let actor: Actor = "guest";
    const member = async () => actor === "member";
    const admin = async () => actor === "admin";
    const record = () => ({ id: 1, user_id: 1, access, configuration: {} });
    const community = () => ({
      ...record(),
      hasCommunityUsers: member,
      hasCommunityAdmins: admin,
      hasCommunityPromoters: async () => false,
    });
    const group = () => ({
      ...record(),
      Community: community(),
      hasGroupUsers: member,
      hasGroupAdmins: admin,
      hasGroupPromoters: async () => false,
    });
    const post = () => ({ ...record(), Group: group() });
    ctx.mock.method(models.User, "findOne", async () => record());
    ctx.mock.method(models.Domain, "findOne", async () => ({
      ...record(),
      hasDomainUsers: member,
      hasDomainAdmins: admin,
    }));
    ctx.mock.method(models.Organization, "findOne", async () => ({
      ...record(),
      hasOrganizationUsers: member,
      hasOrganizationAdmins: admin,
    }));
    ctx.mock.method(models.Community, "findOne", async () => community());
    ctx.mock.method(models.Group, "findOne", async () => group());
    ctx.mock.method(models.Post, "findOne", async () => post());
    ctx.mock.method(models.Point, "findOne", async () => ({
      ...record(),
      Post: post(),
    }));
    ctx.mock.method(models.Image, "findOne", async () => ({
      ...record(),
      PostUserImages: [post()],
    }));
    ctx.mock.method(models.Category, "findOne", async () => ({
      ...record(),
      Group: group(),
    }));
    const decisions: string[] = [];
    for (const level of [0, 2]) {
      access = level;
      for (const identity of [
        "guest",
        "anonymous",
        "outsider",
        "member",
        "admin",
        "owner",
      ] as const) {
        actor = identity;
        const granted: string[] = [];
        for (const [action, path] of Object.entries(paths)) {
          if (await allowed(action, request(actor, path))) granted.push(action);
        }
        decisions.push([level, identity, ...granted].join("|"));
      }
    }
    checkFixture("authorization", decisions);
  },
);

test(
  "post creation respects provider restrictions and handles missing or failed lookups",
  { timeout: 3000 },
  async (ctx) => {
    const group = {
      access: 0,
      user_id: 1,
      configuration: {
        forceSecureSamlLogin: true,
        forceSecureSamlEmployeeLogin: true,
      },
      Community: { access: 0, configuration: {} },
      hasGroupAdmins: async () => false,
    };
    ctx.mock.method(models.Group, "findOne", async () => group);
    const samlRequest = () => {
      const req = request("outsider", "posts/1");
      req.user!.loginProvider = "saml";
      return req;
    };
    assert.equal(
      await allowed("create post", request("outsider", "posts/1")),
      false,
    );
    assert.equal(await allowed("create post", samlRequest()), false);
    const employee = samlRequest();
    employee.user!.private_profile_data = { saml_agency: "test" };
    assert.equal(await allowed("create post", employee), true);
    group.hasGroupAdmins = async () => true;
    assert.equal(
      await allowed("create post", request("admin", "posts/1")),
      true,
    );
    group.hasGroupAdmins = async () => {
      throw new Error("lookup failed");
    };
    assert.equal(await allowed("create post", samlRequest()), false);
  },
);

test("group forms preserve checkbox conventions, numeric limits, ratings and question order", async () => {
  const { updateGroupConfigParameters } =
    await import("../src/controllers/groups/settings.js");
  const group = models.Group.build({
    name: "Survey",
    theme_id: 5,
    configuration: { defaultLocale: "is" },
  });
  const submit = (body: object) =>
    updateGroupConfigParameters(
      { body } as import("../src/httpTypes.js").YpRequest,
      group,
    );
  submit({
    canVote: "false",
    inheritThemeFromCommunity: "1",
    videoPostUploadLimitSec: "620",
    customRatingsText: "Quality,4,Q,Cost,2,C",
    structuredQuestions: JSON.stringify([
      { type: "textField" },
      { type: "textDescription" },
      { type: "radios" },
    ]),
  });
  assert.equal(group.theme_id, null);
  assert.equal(group.configuration?.defaultLocale, "is");
  assert.equal(group.configuration?.canVote, true);
  assert.equal(group.configuration?.videoPostUploadLimitSec, 600);
  assert.deepEqual(group.configuration?.customRatings, [
    { name: "Quality", numberOf: "4", emoji: "Q" },
    { name: "Cost", numberOf: "2", emoji: "C" },
  ]);
  assert.deepEqual(group.configuration?.structuredQuestionsJson, [
    { type: "textField", questionIndex: 1 },
    { type: "textDescription" },
    { type: "radios", questionIndex: 2 },
  ]);
  submit({
    canVote: false,
    customRatingsText: true,
    structuredQuestions: "{invalid",
  });
  assert.equal(group.configuration?.canVote, false);
  assert.equal(group.configuration?.customRatings, null);
  assert.equal(group.configuration?.structuredQuestionsJson, null);
});
