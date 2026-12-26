import assert from "node:assert/strict";
import { parse } from "csv-parse/sync";
import type { HttpFixture } from "../backendHttp.js";

export async function checkExports({
  ctx,
  db,
  user,
  group,
  community,
  domain,
  request,
}: HttpFixture) {
  const csv = async (uri: string) => {
    const response = await request(uri);
    assert.equal(response.status, 200, uri);
    assert.match(
      response.headers.get("content-disposition") ?? "",
      /attachment.*\.csv/,
    );
    return parse(await response.text()) as string[][];
  };
  await ctx.test(
    "CSV logins and memberships preserve multiline fields, missing users and literal formulas",
    async () => {
      const name = 'A "quoted",\nname';
      const sample = await db.User.create({
        name,
        status: "active",
        ssn: "0012",
        email: "missing-user@example.invalid",
      });
      await community.addCommunityUser(sample);
      const members = await csv(
        "/communities/" + community.id + "/export_users",
      );
      assert.deepEqual(
        members.find((row) => row[0] === String(sample.id)),
        [String(sample.id), name, sample.email, "0012"],
      );
      const values = {
        community_id: community.id,
        domain_id: domain.id,
        status: "active",
        access: 0,
        type: "activity.user.login",
        object: { loginType: "=1+1", userDepartment: "Sales, Marketing" },
      };
      await db.AcActivity.create({ ...values, user_id: sample.id });
      await db.AcActivity.create({
        ...values,
        user_id: null,
        object: { loginType: "orphan" },
      });
      assert.equal(
        (await request("/domains/" + domain.id + "/export_logins")).status,
        401,
      );
      await domain.addDomainAdmin(user);
      for (const base of [
        "/communities/" + community.id,
        "/domains/" + domain.id,
      ]) {
        const rows = await csv(base + "/export_logins");
        assert.deepEqual(
          rows.find((row) => row[1] === String(sample.id))?.slice(2),
          [name, sample.email, "'=1+1", "Sales, Marketing"],
        );
        assert.deepEqual(rows.find((row) => row[4] === "orphan")?.slice(1), [
          "",
          "",
          "",
          "orphan",
          "",
        ]);
      }
      await community.removeCommunityUser(sample);
      await domain.removeDomainAdmin(user);
    },
  );
}
