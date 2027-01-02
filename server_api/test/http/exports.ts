import JSZip from "jszip";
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

  await ctx.test(
    "survey downloads preserve a skipped question and use the answered occurrence's choice code",
    async () => {
      const choice = (text: string, subCode: string) => ({
        type: "radios" as const,
        uniqueId: "place",
        text,
        radioButtons: [{ text: "Same", subCode }],
      });
      const survey = await db.Group.create({
        name: "Branching survey",
        community_id: community.id,
        user_id: user.id,
        access: db.Group.ACCESS_PUBLIC,
        configuration: {
          exportSubCodesForRadiosAndCheckboxes: true,
          structuredQuestionsJson: [
            {
              uniqueId: "route",
              type: "radios",
              text: "Route",
              radioButtons: [{ text: "Skip", skipTo: "section]" }],
            },
            choice("Skipped place", "A"),
            { uniqueId: "section", type: "textHeader", text: "Section" },
            choice("Selected place", "B"),
          ],
        },
      });
      const path = "/groups/" + survey.id;
      const structuredAnswers = [
        { uniqueId: "route", value: "Skip" },
        { uniqueId: "place", questionIndex: 3, value: "Same" },
      ];
      assert.equal(
        (await request(path + "/survey", "POST", { structuredAnswers })).status,
        200,
      );
      const post = await db.Post.unscoped().findOne({
        where: { group_id: survey.id, content_type: db.Post.CONTENT_SURVEY },
        rejectOnEmpty: true,
      });
      assert.deepEqual(
        post.public_data?.structuredAnswersJson,
        structuredAnswers,
      );
      const [headers, row] = await csv(path + "/export_group");
      assert.equal(row[headers.indexOf("place-Skipped place")], "");
      assert.equal(row[headers.indexOf("place-Selected place")], "B");
      const response = await request(path + "/export_group_docx");
      assert.equal(response.status, 200);
      const file = await JSZip.loadAsync(await response.arrayBuffer());
      const text = await file.file("word/document.xml")!.async("string");
      assert.doesNotMatch(text, /Skipped place/);
      assert.match(text, /Selected place.*Same/s);
    },
  );
  await ctx.test(
    "direct CSV and DOCX group downloads agree on legacy answers and exclude deleted content",
    async (t) => {
      const original = (await group.reload()).configuration;
      t.after(async () => {
        await group.update({ configuration: original });
      });
      await group.update({
        configuration: { structuredQuestions: "Where,50,Why,100" },
      });
      const common = {
        ip_address: "192.0.2.200",
        user_agent: "test",
        status: "published",
        group_id: group.id,
        user_id: user.id,
        content_type: 0,
        description: "Legacy",
      };
      const post = await db.Post.create({
        ...common,
        name: 'Quote "1", Street',
        location: { latitude: 0, longitude: 10 },
        public_data: { structuredAnswers: "A, B%!#xLine A\nLine B" },
      });
      await db.Post.create({
        ...common,
        name: "Deleted content",
        deleted: true,
      });
      const base = "/groups/" + group.id + "/export_group";
      const [headers, ...rows] = await csv(base);
      const row = rows.find((row) => Number(row[1]) === post.id);
      assert.ok(row);
      assert.equal(row[headers.indexOf("Where")], "A, B");
      assert.equal(row[headers.indexOf("Why")], "Line A\nLine B");
      assert.equal(row[headers.indexOf("Post Name")], post.name);
      assert.equal(row[headers.indexOf("Latitude")], "0");
      assert.equal(
        row[headers.indexOf("Url")],
        "https://" + domain.domain_name + "/post/" + post.id,
      );
      assert.ok(!rows.flat().includes("Deleted content"));
      const response = await request(base + "_docx");
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-disposition") ?? "", /\.docx/);
      const file = await JSZip.loadAsync(await response.arrayBuffer());
      const text = await file.file("word/document.xml")!.async("string");
      assert.match(text, /A, B/);
      assert.match(text, /Line B/);
      assert.ok(text.includes(domain.domain_name + "/post/" + post.id));
      assert.doesNotMatch(text, /Deleted content/);
      await post.update({ deleted: true });
    },
  );
}
