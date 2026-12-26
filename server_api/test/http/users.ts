import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";

const sessionPath = "/users/loggedInUser/isloggedin";
function checkPrivacy(body: unknown) {
  assert.doesNotMatch(
    JSON.stringify(body),
    /private_profile_data|encrypted_password|reset_password_(token|expires)|private-answer/,
  );
}

export async function checkUsers({
  ctx,
  db,
  user,
  domain,
  community,
  group,
  request,
  origin,
  jobs,
}: HttpFixture) {
  await ctx.test(
    "login and session report registration without leaking private answers or API keys",
    async () => {
      const guest = await request(sessionPath, "GET", undefined, false);
      assert.equal(
        ((await guest.json()) as { notLoggedIn?: boolean }).notLoggedIn,
        true,
      );
      assert.equal(
        (await request("/users/login", "POST", {}, false)).status,
        401,
      );
      const answers = { registration_answers: ["private-answer"] };
      assert.equal(
        (await request("/users/setRegistrationAnswers", "PUT", answers, false))
          .status,
        401,
      );
      assert.equal(
        (await request("/users/setRegistrationAnswers", "PUT", answers)).status,
        200,
      );
      const keyResponse = await request("/users/createApiKey", "POST", {});
      assert.equal(keyResponse.status, 200);
      const { apiKey } = (await keyResponse.json()) as { apiKey: string };
      assert.equal(apiKey.length, 48);
      const stored = await db.User.findByPk(user.id, { rejectOnEmpty: true });
      assert.equal(stored.private_profile_data?.apiKey, apiKey);
      for (const response of [
        await request(sessionPath),
        await request("/users/login", "POST", {}),
      ]) {
        assert.equal(response.status, 200);
        const body = (await response.json()) as {
          id: number;
          email: string;
          hasRegistrationAnswers: boolean;
          Endorsements: unknown[];
        };
        assert.equal(body.id, user.id);
        assert.equal(body.email, user.email);
        assert.ok(body.hasRegistrationAnswers);
        assert.ok(Array.isArray(body.Endorsements));
        checkPrivacy(body);
        assert.ok(!JSON.stringify(body).includes(apiKey));
      }
      const logout = await request("/users/logout", "POST", {});
      assert.equal(logout.status, 200);
      assert.match(logout.headers.get("set-cookie") ?? "", /Expires=/);
    },
  );
  await ctx.test(
    "SAML settings depend on the referred group and actual administrator membership",
    async () => {
      const config = (await group.reload()).configuration;
      try {
        await group.update({
          configuration: { ...config, forceSecureSamlLogin: true },
        });
        for (const [session, expected] of [
          ["guest", true],
          ["owner", null],
        ] as const) {
          const response = await fetch(origin + sessionPath, {
            headers: {
              "x-test-session": session,
              referer: origin + "/group/" + group.id,
            },
          });
          const settings = (await response.json()) as {
            forceSecureSamlLogin: boolean | null;
          };
          assert.equal(settings.forceSecureSamlLogin, expected);
        }
      } finally {
        await group.update({ configuration: config });
      }
    },
  );
  await ctx.test(
    "admin, promoter and membership queries preserve IDs and named nested records",
    async () => {
      const prefix = "/users/loggedInUser/";
      assert.equal(
        await (
          await request(prefix + "adminRights", "GET", undefined, false)
        ).text(),
        "0",
      );
      await group.addGroupPromoter(user.id);
      for (const [path, key] of [
        ["promoterRights", "GroupPromoters"],
        ["adminRights", "GroupAdmins"],
        ["memberships", "GroupUsers"],
        ["adminRightsWithNames", "GroupAdmins"],
        ["membershipsWithNames", "GroupUsers"],
      ]) {
        const response = await request(prefix + path);
        assert.equal(response.status, 200, path);
        const body = (await response.json()) as Record<
          string,
          { id: number; name?: string; Community?: { id: number } }[]
        >;
        const found = body[key].find((item) => item.id === group.id);
        assert.ok(found, path);
        if (path.includes("WithNames")) {
          assert.equal(found.name, group.name);
          assert.equal(found.Community?.id, community.id);
        } else assert.deepEqual(found, { id: group.id });
        if (path === "memberships")
          assert.ok(body.DomainUsers.some((item) => item.id === domain.id));
      }
    },
  );
  await ctx.test(
    "registration normalizes email, rejects duplicates and consumes a password reset once",
    async () => {
      const registration = {
        email: "OTHER-ACCOUNT@EXAMPLE.INVALID",
        name: "New person",
        password: "before-reset",
        registration_answers: ["private-answer"],
      };
      const response = await request(
        "/users/register",
        "POST",
        registration,
        false,
      );
      assert.equal(response.status, 200);
      const account = (await response.json()) as { id: number; email: string };
      assert.equal(account.email, registration.email.toLowerCase());
      checkPrivacy(account);
      assert.equal(
        (await request("/users/register", "POST", registration, false)).status,
        401,
      );
      assert.equal(
        (
          await request(
            "/users/forgot_password",
            "POST",
            { email: registration.email },
            false,
          )
        ).status,
        200,
      );
      const record = await db.User.findByPk(account.id, {
        rejectOnEmpty: true,
      });
      assert.ok(record.reset_password_token);
      const path = "/users/reset/" + record.reset_password_token;
      const check = await request(path, "GET", undefined, false);
      assert.equal(check.status, 200);
      checkPrivacy(await check.json());
      const results = await Promise.all(
        [1, 2].map(async () => {
          const response = await request(
            path,
            "POST",
            { password: "after-reset" },
            false,
          );
          assert.equal(response.status, 200);
          return (await response.json()) as { error?: string; id?: number };
        }),
      );
      assert.equal(results.filter((r) => r.error === "not_found").length, 1);
      assert.equal(results.filter((r) => r.id === record.id).length, 1);
      checkPrivacy(results);
      await record.reload();
      assert.equal(record.reset_password_token, null);
      assert.equal(record.legacy_passwords_disabled, true);
      await new Promise<void>((resolve, reject) =>
        record.validatePassword("after-reset", (err, ok) =>
          ok ? resolve() : reject(err ?? new Error("password unchanged")),
        ),
      );
      assert.deepEqual(
        await (await request(path, "GET", undefined, false)).json(),
        { error: "not_found" },
      );
    },
  );
  await ctx.test(
    "invitation claims are single-use and add membership exactly once",
    async () => {
      const target = await db.Group.create({
        name: "Invite only",
        community_id: community.id,
        access: 1,
        user_id: user.id,
      });
      const token = "only-once";
      await db.Invite.create({
        type: db.Invite.INVITE_TO_GROUP,
        token,
        group_id: target.id,
        from_user_id: user.id,
        metadata: { toEmail: user.email },
      });
      const info = await request(
        "/users/get_invite_info/" + token,
        "GET",
        undefined,
        false,
      );
      assert.equal(
        ((await info.json()) as { targetName: string }).targetName,
        target.name,
      );
      const results = await Promise.all(
        [1, 2].map(() => request("/users/accept_invite/" + token, "POST", {})),
      );
      assert.deepEqual(
        results.map((response) => response.status).sort(),
        [200, 404],
      );
      assert.deepEqual(await results.find((r) => r.status === 200)?.json(), {
        name: target.name,
        redirectTo: "/group/" + target.id,
      });
      assert.ok(await target.hasGroupUser(user.id));
      assert.equal((await target.reload()).counter_users, 1);
      assert.equal(
        (await request("/users/get_invite_info/" + token)).status,
        404,
      );
    },
  );
  await ctx.test(
    "anonymous registration respects group settings and reuses a single participant per session",
    async () => {
      const target = await db.Group.create({
        name: "One time",
        community_id: community.id,
        access: 0,
        user_id: user.id,
      });
      const register = () =>
        request(
          "/users/register_anonymously",
          "POST",
          { groupId: target.id, oneTimeLoginName: "Visitor" },
          false,
        );
      assert.equal((await register()).status, 401);
      await target.update({
        configuration: { allowOneTimeLoginWithName: true },
      });
      const first = (await (await register()).json()) as {
        id: number;
        name: string;
      };
      assert.equal(first.name, "Visitor");
      assert.equal(
        ((await (await register()).json()) as { id: number }).id,
        first.id,
      );
      checkPrivacy(first);
    },
  );
  await ctx.test(
    "linking requires the destination password and moves the identity before queuing endorsements",
    async () => {
      const email = "destination@example.invalid";
      const target = db.User.build({ name: "Linked", email, status: "active" });
      target.createPasswordHash("destination-password");
      await target.save();
      const before = user.facebook_id;
      await user.update({ facebook_id: "334455" });
      user.loginProvider = "facebook";
      try {
        const link = async (password: string) =>
          (
            await request("/users/missingEmail/linkAccounts", "PUT", {
              email,
              password,
            })
          ).json();
        const start = jobs.length;
        assert.deepEqual(await link("invalid"), { error: "wrong password" });
        assert.equal(jobs.length, start);
        assert.deepEqual(await link("destination-password"), {
          email,
          accountLinked: true,
        });
        assert.equal(String((await target.reload()).facebook_id), "334455");
        assert.equal((await user.reload()).facebook_id, null);
        assert.deepEqual(jobs.at(-1)?.data, {
          type: "move-user-endorsements",
          toUserId: target.id,
          fromUserId: user.id,
        });
      } finally {
        delete user.loginProvider;
        await user.update({ facebook_id: before });
      }
    },
  );
}
