import assert from "node:assert/strict";
import type { HttpFixture } from "../backendHttp.js";
import { deletionFixture } from "../workers/deletion.js";
import { overlap } from "../workers/overlap.js";
import { translationKey } from "../../src/services/models/translation/keys.js";

interface Texts {
  items: YpTranslationTextData[];
  surveyQuestionTranslations?: string[];
  registrationQuestionTranslations?: string[];
}

export async function checkTranslations(fixture: HttpFixture) {
  const { db, user, ctx, request } = fixture;
  const { community, group, post } = await deletionFixture(
    fixture,
    "translator",
  );
  const other = await deletionFixture(fixture, "other-translator");
  const groupPath = "/groups/" + group.id;
  const communityPath = "/communities/" + community.id;
  const cache = db.AcTranslationCache;
  await community.addCommunityAdmin(user);
  await group.addGroupAdmin(user);
  await group.update({
    configuration: {
      alternativePointForHeader: "For",
      allOurIdeas: { earl: { active: true, question_id: 71 } },
      structuredQuestionsJson: [
        {
          text: "Options",
          type: "radios",
          radioButtons: [{ text: "Yes" }, { text: "No" }],
        },
      ],
      registrationQuestionsJson: [{ text: "Where?", type: "textField" }],
    },
  });
  await post.update({
    name: "Hello world",
    public_data: {
      tags: "bike,car",
      structuredAnswersJson: [
        { uniqueId: "a", value: 0 },
        { uniqueId: "b", value: false },
        { uniqueId: "c", value: "yes" },
      ],
    },
  });
  const targetLocale = "is_IS";
  const structured = (data: object) =>
    request(groupPath + "/update_structured_translations", "PUT", {
      targetLocale,
      ...data,
    });
  const listing = async (path: string) => {
    const response = await request(
      path + "/get_translation_texts?targetLocale=" + targetLocale,
    );
    assert.equal(response.status, 200);
    return (await response.json()) as Texts;
  };
  await ctx.test(
    "the translation editor shares survey keys, option order and falsy answer values with the reader",
    async (t) => {
      t.mock.method(cache, "getSurveyTranslationsFromGoogle", () =>
        assert.fail("uncached survey"),
      );
      for (const [type, questions, translations] of [
        ["registration", ["Where?"], ["Hvar?"]],
        ["survey", ["Options", "Yes", "No"], ["Valkostir", "Já", "Nei"]],
      ] as const)
        assert.equal(
          (await structured({ type, questions, translations })).status,
          200,
        );
      assert.equal(
        (
          await structured({
            type: "survey",
            questions: ["Before"],
            translations: ["Áður"],
          })
        ).status,
        409,
      );
      const first = await listing(groupPath);
      assert.deepEqual(first.surveyQuestionTranslations, [
        "Valkostir",
        "Já",
        "Nei",
      ]);
      assert.deepEqual(first.registrationQuestionTranslations, ["Hvar?"]);
      const entry = first.items.find((item) => item.textType === "PostAnswer");
      assert.equal(entry?.indexKey, `PostAnswer-${post.id}-is-621457157`);
      const translations = ["0", "false", "já"];
      assert.equal(
        (await structured({ type: entry!.indexKey, translations })).status,
        200,
      );
      assert.equal(
        (await structured({ type: entry!.indexKey, translations: ["bad"] }))
          .status,
        400,
      );
      assert.equal(
        (
          await structured({
            type: `PostAnswer-${other.post.id}-is-621457157`,
            translations,
          })
        ).status,
        403,
      );
      const row = await cache.findOne({
        where: { index_key: entry!.indexKey! },
      });
      assert.deepEqual(JSON.parse(row!.content), translations);
      const cached = await new Promise<string[]>((resolve, reject) =>
        cache.getSurveyAnswerTranslations(
          post.id,
          targetLocale,
          (error, result) => (error ? reject(error) : resolve(result ?? [])),
        ),
      );
      assert.deepEqual(cached, translations);
    },
  );

  await ctx.test(
    "private survey responses accept both answer edits only in their current collection",
    async () => {
      const content = "Private response";
      const submit = await request(groupPath + "/survey", "POST", {
        structuredAnswers: [{ uniqueId: "private", value: content }],
      });
      assert.equal(submit.status, 200);
      const response = await db.Post.unscoped().findOne({
        where: { group_id: group.id, content_type: db.Post.CONTENT_SURVEY },
        rejectOnEmpty: true,
      });
      assert.equal(response.status, "blocked");
      const key = translationKey(
        "PostAnswer",
        response.id,
        targetLocale,
        content,
      );
      const edit = (
        path: string,
        translatedText: string,
        textType = "PostAnswer",
      ) =>
        request(path + "/update_translation", "PUT", {
          textType,
          contentId: response.id,
          targetLocale,
          content: textType === "postName" ? response.name : content,
          translatedText,
        });
      const save = (text: string) =>
        structured({ type: key, translations: [text] });
      const cached = async () =>
        (
          await cache.findOne({
            where: { index_key: key },
            rejectOnEmpty: true,
          })
        ).content;
      assert.equal((await edit(groupPath, "Eitt")).status, 200);
      assert.equal(await cached(), '["Eitt"]');
      assert.equal((await edit(communityPath, "Tvö")).status, 200);
      assert.equal((await save("Þrjú")).status, 200);
      assert.equal(await cached(), '["Þrjú"]');
      assert.equal((await edit(groupPath, "title", "postName")).status, 403);
      assert.equal(await db.Post.findByPk(response.id), null);
      await response.update({ content_type: db.Post.CONTENT_IDEA });
      assert.equal((await save("idea")).status, 403);
      assert.equal((await edit(groupPath, "idea")).status, 403);
      await response.update({
        content_type: db.Post.CONTENT_SURVEY,
        group_id: other.group.id,
      });
      assert.equal((await save("wrong group")).status, 403);
      assert.equal((await edit(communityPath, "wrong community")).status, 403);
      await response.update({ group_id: group.id });
      await overlap(
        db,
        (transaction) =>
          db.Post.unscoped().findByPk(response.id, {
            transaction,
            lock: transaction.LOCK.UPDATE,
          }),
        async () => {
          assert.equal((await edit(communityPath, "transferred")).status, 403);
        },
        (transaction) =>
          group.update({ community_id: other.community.id }, { transaction }),
      );
      await group.update({ community_id: community.id });
      await overlap(
        db,
        (transaction) => response.update({ deleted: true }, { transaction }),
        async () => {
          assert.equal((await save("deleted")).status, 403);
        },
      );
      assert.equal((await edit(groupPath, "deleted")).status, 403);
      assert.equal(await cached(), '["Þrjú"]');
    },
  );
  await ctx.test(
    "community translation lists and updates cannot reach another community, post or configuration",
    async () => {
      const texts = await listing(communityPath);
      assert.deepEqual(
        texts.items
          .filter((x) => x.textType === "postName")
          .map((x) => x.contentId),
        [post.id],
      );
      const update = (path: string, body: object) =>
        request(path + "/update_translation", "PUT", {
          targetLocale,
          translatedText: "Halló",
          ...body,
        });
      const base = {
        contentId: post.id,
        textType: "postName",
        content: post.name,
      };
      assert.equal((await update(groupPath, base)).status, 200);
      assert.equal(
        (await update(communityPath, { ...base, translatedText: "Góðan dag" }))
          .status,
        200,
      );
      const found = (await listing(communityPath)).items.find(
        (x) => x.textType === "postName",
      );
      assert.equal(found?.translatedText, "Góðan dag");
      assert.equal(
        await cache.count({
          where: { index_key: `postName-${post.id}-is-1202130084` },
        }),
        1,
      );
      assert.equal(
        (await update(groupPath, { ...base, content: "old title" })).status,
        409,
      );
      assert.equal(
        (
          await update(communityPath, {
            ...base,
            contentId: other.post.id,
            textType: "postTags",
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await update(groupPath, {
            ...base,
            contentId: other.group.id,
            textType: "alternativePointForHeader",
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await update(communityPath, {
            ...base,
            contentId: group.id,
            textType: "alternativePointForHeader",
            content: "For",
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await update(communityPath, {
            ...base,
            contentId: other.community.id,
            textType: "communityName",
          })
        ).status,
        403,
      );
      assert.equal(
        (await request(groupPath + "/get_translation_texts")).status,
        400,
      );
      const answer = {
        contentId: post.id,
        textType: "PostAnswer",
        content: "0falseyes",
        targetLocale: "zh_TW",
      };
      assert.equal(
        (
          await update(groupPath, {
            ...answer,
            translatedText: JSON.stringify(["0", "false", "是"]),
          })
        ).status,
        200,
      );
      assert.equal(
        await cache.count({
          where: { index_key: `PostAnswer-${post.id}-zh-TW-621457157` },
        }),
        1,
      );
    },
  );
  await ctx.test(
    "single survey answer edits preserve plain text that parses as JSON and validate explicit lists",
    async () => {
      const edit = (translatedText: string, content = "yes") =>
        request(groupPath + "/update_translation", "PUT", {
          textType: "PostAnswer",
          contentId: post.id,
          targetLocale,
          content,
          translatedText,
        });
      assert.equal((await edit("false", "0falseyes")).status, 400);
      await post.update({
        public_data: {
          structuredAnswersJson: [{ uniqueId: "solo", value: "yes" }],
        },
      });
      const entry = (await listing(groupPath)).items.find(
        (item) => item.textType === "PostAnswer",
      );
      assert.ok(entry?.indexKey);
      const where = { index_key: entry.indexKey };
      const saved = async () =>
        (await cache.findOne({ where, rejectOnEmpty: true })).content;
      for (const text of [
        "123",
        "false",
        "null",
        '"quoted"',
        '{"value":"text"}',
        " 1e2 ",
        "ordinary",
      ]) {
        assert.equal((await edit(text)).status, 200, text);
        assert.equal(await saved(), JSON.stringify([text]));
      }
      const list = JSON.stringify(["já"]);
      assert.equal((await edit(list)).status, 200);
      for (const input of ["[]", "[123]", '["yes","no"]'])
        assert.equal((await edit(input)).status, 400);
      assert.equal(await saved(), list);
    },
  );
}
