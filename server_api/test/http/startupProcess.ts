import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { mock } from "node:test";

interface Options {
  host?: string;
  cookie?: string;
  post?: object;
}
interface Result {
  status?: number;
  body: string;
  cookie?: string;
  location?: string;
}

function client(port: number) {
  return (
    path: string,
    { host = "same.app2.invalid", cookie, post }: Options = {},
  ) =>
    new Promise<Result>((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          path,
          method: post ? "POST" : "GET",
          headers: {
            host,
            "user-agent": "YP integration tests",
            "content-type": "application/json",
            ...(cookie && { cookie }),
          },
          signal: AbortSignal.timeout(5000),
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => {
            body += chunk;
          });
          res.on("error", reject);
          res.on("end", () =>
            resolve({
              body,
              status: res.statusCode,
              cookie: res.headers["set-cookie"]?.[0].split(";")[0],
              location: res.headers.location,
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(post ? JSON.stringify(post) : undefined);
    });
}

async function run() {
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(process.env.YP_DEV_DATABASE_NAME?.endsWith("_test"));
  assert.equal(process.env.YOUR_PRIORITIES_LISTEN_HOST, "127.0.0.1");
  const { default: db } = await import("../../src/models/index.cjs");
  const { default: queue } =
    await import("../../src/services/workers/queue.cjs");
  const { NewAiModelSetup } =
    await import("../../src/agents/managers/newAiModelSetup.js");
  const { YourPrioritiesApi } = await import("../../src/app.js");
  mock.method(NewAiModelSetup, "setupAiModels", () => {});
  const added = mock.method(queue, "add", () => {});
  const api = new YourPrioritiesApi(0);
  assert.equal(api.initialize(), api.initialize());
  await api.listen();
  const addr = api.httpServer?.address();
  assert.ok(addr && typeof addr !== "string");
  const send = client(addr.port);
  const opts = {
    ip_address: "192.0.2.5",
    user_agent: "probe",
    access: 0,
    default_locale: "en",
  };
  async function create(i: number) {
    const domain = await db.Domain.create({
      ...opts,
      name: "Test " + i,
      domain_name: "app" + i + ".invalid",
    });
    return db.Community.create({
      ...opts,
      name: "Community " + i,
      hostname: "same",
      domain_id: domain.id,
    });
  }
  await create(1);
  const community = await create(2);
  for (const i of [2, 1]) {
    const manifest = await send("/manifest.json", {
      host: `same.app${i}.invalid`,
    });
    assert.equal(manifest.status, 200);
    assert.equal(JSON.parse(manifest.body).name, "Community " + i);
  }
  assert.equal(
    (await send("/g/12")).location,
    "http://same.app2.invalid/group/12",
  );
  assert.equal((await send("/unknown.route")).status, 404);
  const path = "/api/users/loggedInUser/isloggedin";
  const guest = await send(path);
  assert.equal(guest.status, 200);
  assert.ok(JSON.parse(guest.body).notLoggedIn);
  const group = await db.Group.create({
    name: "private",
    community_id: community.id,
    access: 2,
  });
  const token = randomUUID();
  const invite = await db.Invite.create({
    token,
    type: db.Invite.INVITE_TO_COMMUNITY_AND_GROUP_AS_ANON,
    community_id: community.id,
    group_id: group.id,
  });
  const join = path + "?anonInvite=true&token=" + token;
  const results = await Promise.all([send(join), send(join)]);
  const members = results.filter((r) => JSON.parse(r.body).id);
  assert.equal(members.length, 1);
  const [login] = members;
  assert.equal(login.status, 200);
  assert.ok(login.cookie);
  const again = await send(path, { cookie: login.cookie });
  assert.equal(JSON.parse(again.body).id, JSON.parse(login.body).id);
  assert.equal(JSON.parse(again.body).loginProvider, "email");
  assert.equal(await group.countGroupUsers(), 1);
  assert.ok((await invite.reload()).joined_at);
  assert.ok(JSON.parse((await send(join)).body).notLoggedIn);

  const identifier = "startup@example.invalid";
  const password = randomUUID();
  const account = db.User.build({
    name: "Login test",
    email: identifier,
    status: "active",
  });
  account.createPasswordHash(password);
  await account.save();
  const endpoint = "/api/users/login";
  assert.equal(
    (await send(endpoint, { post: { identifier, password: "invalid" } }))
      .status,
    401,
  );
  const signedIn = await send(endpoint, { post: { identifier, password } });
  assert.equal(signedIn.status, 200);
  assert.equal(JSON.parse(signedIn.body).id, account.id);
  assert.ok(signedIn.cookie);
  // Check the real route mount with Passport. A replay missing its owner
  // must stop before the ordinary post controller can create an idea.
  const unbound = await send("/api/pending/posts/" + group.id, {
    cookie: signedIn.cookie,
    post: { name: "Unbound submission" },
  });
  assert.equal(unbound.status, 412);
  assert.equal(JSON.parse(unbound.body).code, "PENDING_OWNER_MISMATCH");
  assert.equal(
    JSON.parse((await send(path, { cookie: signedIn.cookie })).body).id,
    account.id,
  );
  assert.ok((await account.reload()).last_login_at);
  assert.ok(
    added.mock.calls.some(
      ({ arguments: [name, data] }) =>
        name === "delayed-job" &&
        data &&
        "workData" in data &&
        data.type === "create-priority-activity" &&
        data.workData?.type === "activity.user.login" &&
        data.workData.access === db.AcActivity.ACCESS_PRIVATE,
    ),
  );
  await api.redisClient.close();
  await db.sequelize.close();
}

if (process.send) {
  run().then(
    () => process.send!("passed", () => process.exit(0)),
    (error) =>
      process.send!(
        error instanceof Error ? error.stack : "Startup failed",
        () => process.exit(1),
      ),
  );
}
