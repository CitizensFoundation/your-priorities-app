import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import type { YpPostEdit } from "../../src/yp-post/yp-post-edit.js";
import type { YpSimpleHtmlEditor } from "../../src/yp-survey/yp-simple-html-editor.js";
import "../../src/yp-post/yp-post-edit.js";
import { YpTestHelpers } from "../../src/common/test/setup-app.js";
import type { YpStructuredQuestionEdit } from "../../src/yp-survey/yp-structured-question-edit.js";
import type { YpMagicText } from "../../src/yp-magic-text/yp-magic-text.js";
import type { YpPostListItem } from "../../src/yp-post/yp-post-list-item.js";
import type { YpPostCard } from "../../src/yp-post/yp-post-card.js";
import type { YpPostHeader } from "../../src/yp-post/yp-post-header.js";
import type { YpRegistrationQuestions } from "../../src/yp-user/yp-registration-questions.js";
import { YpSurveyHelpers } from "../../src/yp-survey/YpSurveyHelpers.js";
import { pendingIdeaSummary } from "../../src/yp-post/idea-preview.js";
import "../../src/yp-post/yp-post-list-item.js";
import "../../src/yp-post/yp-post-card.js";
import "../../src/yp-post/yp-post-header.js";
import "../../src/yp-user/yp-registration-questions.js";

function idea(id: number) {
  const post = YpTestHelpers.getPost();
  post.id = id;
  post.language = "is";
  post.Group.configuration.structuredQuestionsJson = [
    { uniqueId: "hidden", type: "textField", text: "Private", hiddenToUser: true },
    { uniqueId: "where", type: "radios", text: "Hvar", radioButtons: [{ text: "A" }, { text: "B" }] },
    { uniqueId: "count", type: "numberField", text: "Number" },
    { uniqueId: "agree", type: "checkbox", text: "Agree" },
  ];
  post.public_data = {
    law_issue: { sessionId: "", issueId: "", issueStatus: "" },
    transcript: { text: "", inProgress: false, noMachineTranslation: false, userEdited: false, language: "is" },
    structuredAnswersJson: [
      { uniqueId: "hidden", value: "Confidential" },
      { uniqueId: "where", value: "Reykjavík" },
      { uniqueId: "count", value: 0 },
      { uniqueId: "agree", value: false },
    ],
  };
  return post;
}

const reply = (label: string) => [
  ["Hidden", "Where", "A", "B", "Number", "Agree"],
  ["Confidential", label, "0", "false"],
];

describe("Structured idea responses", () => {
  before(async () => {
    YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  it("keeps the original position when only the second optional idea question is answered", async () => {
    const post = idea(31);
    const group = post.Group;
    group.configuration.structuredQuestionsJson = [
      { type: "radios", uniqueId: "place", text: "First", radioButtons: [{ text: "Same" }] },
      { type: "textHeader", text: "Section" },
      { type: "radios", uniqueId: "place", text: "Second", radioButtons: [{ text: "Same" }] },
      { type: "checkbox", uniqueId: "other", text: "Other" },
    ];
    const form = await fixture<YpPostEdit>(html`
      <yp-post-edit .group=${group} .post=${post} .new=${true} .newPost=${true}
        .postDescriptionLimit=${9999}></yp-post-edit>`);
    form._setupGroup(group);
    await waitUntil(() => form.liveQuestionIds.length === 3);
    const field = form.$$("#structuredQuestionContainer_2") as YpStructuredQuestionEdit;
    field.setAnswer("Same");
    expect(await form._collectStructuredAnswers()).to.eql([
      { uniqueId: "place", questionIndex: 2, value: "Same" },
      { uniqueId: "other", value: false },
    ]);
  });

  for (const creating of [true, false]) {
    it(`serializes live legacy text fields when ${creating ? "creating" : "editing"} an idea`, async () => {
      const post = idea(31);
      const group = post.Group;
      delete group.configuration.structuredQuestionsJson;
      group.configuration.structuredQuestions = "Where?,80,Why,120,Details,75";
      post.public_data!.structuredAnswers = creating ? "" : "Old park%!#xOld reason%!#xKeep this";
      const form = await fixture<YpPostEdit>(html`
        <yp-post-edit .group=${group} .post=${post} .new=${creating} .newPost=${creating}
          .postDescriptionLimit=${9999}></yp-post-edit>`);
      await form.updateComplete;
      const fields = form.shadowRoot!.querySelectorAll<YpStructuredQuestionEdit>("yp-structured-question-edit");
      expect(fields).to.have.length(3);
      const answers = ["Harbour, west", creating ? "More trees & benches" : "", creating ? "" : "Keep this"];
      for (const index of [0, 1]) {
        const field = fields[index];
        await field.updateComplete;
        const input = field.$$("#structuredQuestion_" + index) as HTMLInputElement;
        expect(input.value).to.equal(creating ? "" : ["Old park", "Old reason"][index]);
        input.value = answers[index];
        input.dispatchEvent(new Event("input"));
      }
      let submitted: object | undefined;
      form.submit = async () => { submitted = form.formElement!.serializeForm(); };
      await form.customSubmit();
      expect(submitted).to.deep.include({
        structuredAnswers: answers.join("%!#x"),
        description: `Where?\n${answers[0]}\n\nWhy:\n${answers[1]}\n\nDetails:\n${answers[2]}`,
      });
      if (creating) {
        form.clear();
        await form.updateComplete;
        const fresh = form.shadowRoot!.querySelectorAll<YpStructuredQuestionEdit>("yp-structured-question-edit");
        expect(fresh).to.have.length(3);
        for (const field of fresh) {
          await field.updateComplete;
          expect(field.value).to.equal("");
        }
      }
    });
  }

  it("keeps HTML edits and clears when a translated question replaces the original", async () => {
    const question: YpStructuredQuestionData = {
      type: "textArea", uniqueId: "why", text: "Why?", richTextAllowed: true,
    };
    const saved = [{ uniqueId: "why", value: "<p>Original</p>" }];
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .question=${question} .index=${0} .structuredAnswers=${saved}>
      </yp-structured-question-edit>`);
    const rich = editor.$$("#structuredQuestion_0") as YpSimpleHtmlEditor;
    await rich.updateComplete;
    const content = rich.$$("#htmlEditor")!;
    expect(content.innerHTML).to.equal(saved[0].value);
    for (const [value, label] of [["<p><b>More</b> shade</p>", "Warum?"], ["", "Af hverju?"]]) {
      content.innerHTML = value;
      content.dispatchEvent(value ? new KeyboardEvent("keyup") : new InputEvent("input"));
      editor.question = YpSurveyHelpers.translatedQuestions([question], [label])![0];
      await editor.updateComplete;
      await rich.updateComplete;
      expect(editor.getAnswer()?.value).to.equal(value);
      expect(content.innerHTML).to.equal(value);
    }
    expect(saved[0].value).to.equal("<p>Original</p>");
  });

  it("omits hidden answers and preserves zero and No on all three surfaces", async () => {
    const post = idea(1);
    const views = [
      await fixture<YpPostListItem>(html`<yp-post-list-item .post=${post}></yp-post-list-item>`),
      await fixture<YpPostCard>(html`<yp-post-card .post=${post}></yp-post-card>`),
      await fixture<YpPostHeader>(html`<yp-post-header .post=${post}></yp-post-header>`),
    ];
    for (const view of views) {
      const description = view.shadowRoot!.querySelector<YpMagicText>("#description")!;
      await description.updateComplete;
      const text = description.shadowRoot!.textContent!;
      expect(text).to.include("Reykjavík");
      expect(text).to.include("0");
      expect(text).to.include("No");
      expect(text).not.to.include("Confidential");
      expect(text).not.to.include("Private");
    }
  });

  for (const hiddenFirst of [false, true]) {
    it(`omits an ID shared with a hidden question appearing ${hiddenFirst ? "first" : "last"}`, async () => {
      const post = idea(68);
      const questions = post.Group.configuration.structuredQuestionsJson!;
      const shared = { uniqueId: "hidden", type: "textField", text: "Visible label" } as const;
      questions.splice(hiddenFirst ? 1 : 0, 0, shared);
      const answers = post.public_data!.structuredAnswersJson!;
      answers.splice(hiddenFirst ? 1 : 0, 0, { uniqueId: "hidden", value: "Ambiguous" });
      const view = await fixture<YpPostHeader>(html`<yp-post-header .post=${post}></yp-post-header>`);
      const body = new URLSearchParams({ name: "Proposal", structuredAnswersJson: JSON.stringify(answers) });
      for (const text of [view.structuredAnswerSummary, view.structuredAnswersFormatted,
        pendingIdeaSummary(body.toString(), questions, key => key)]) {
        expect(text).not.to.match(/Confidential|Ambiguous|Visible label|Private/);
        expect(text).to.include("Reykjavík");
      }
      view.translatedQuestions = questions.map(question => ({ ...question, text: "Translated label" }));
      view.translatedAnswers = answers.map(answer => ({ ...answer, value: "Translated " + answer.value }));
      expect(view.structuredAnswersFormatted).to.include("Translated Reykjavík");
      expect(view.structuredAnswersFormatted).not.to.match(/Confidential|Ambiguous/);
      expect(view.structuredAnswerSummary).not.to.match(/Confidential|Ambiguous/);
    });
  }

  it("extracts readable rich previews before truncation and keeps ordinary answers literal", async () => {
    const post = idea(67);
    const rich = '<div><strong title="' + "x".repeat(300) + '">Trees &amp; seats</strong><br>Near the school</div>' +
      '<p>Next block</p><script>hidden script</script>';
    const plain = "<b>literal</b> &amp; 2 < 3";
    post.Group.configuration.structuredQuestionsJson = [
      { uniqueId: "what", type: "textArea", text: "<em>Health &amp; safety</em>", richTextAllowed: true },
      { uniqueId: "why", type: "textField", text: "Why", richTextAllowed: false },
    ];
    post.public_data!.structuredAnswersJson = [
      { uniqueId: "what", value: rich }, { uniqueId: "why", value: plain },
    ];
    const expected = "Health & safety: Trees & seats Near the school Next block Why: " + plain;
    for (const view of [
      await fixture<YpPostListItem>(html`<yp-post-list-item .post=${post}></yp-post-list-item>`),
      await fixture<YpPostCard>(html`<yp-post-card .post=${post}></yp-post-card>`),
    ]) {
      const description = view.shadowRoot!.querySelector<YpMagicText>("#description")!;
      await description.updateComplete;
      expect(view.structuredAnswerSummary).to.equal(expected);
      expect(description.shadowRoot!.textContent).to.include(expected);
      expect(description.shadowRoot!.querySelector("b, strong, script")).to.equal(null);
      expect(view.structuredAnswersFormatted).to.include(rich);
      expect(view.structuredAnswersFormatted).to.include("&lt;b&gt;literal&lt;/b&gt;");
    }
  });

  it("keeps answers with the right idea and resets them on partial translations", async () => {
    const requests: { resolve: (data: unknown) => void; signal?: AbortSignal }[] = [];
    const original = window.serverApi.getSurveyTranslations;
    window.serverApi.getSurveyTranslations = (_post, _language, signal) =>
      new Promise(resolve => requests.push({ resolve, signal }));
    try {
      const view = await fixture<YpPostListItem>(html`<yp-post-list-item .post=${idea(12)}></yp-post-list-item>`);
      view.autoTranslate = true;
      await view.updateComplete;
      view.post = idea(13);
      await view.updateComplete;
      expect(requests[0].signal?.aborted).to.equal(true);
      requests[1].resolve(reply("New idea"));
      await waitUntil(() => view.structuredAnswerSummary.includes("New idea"));
      requests[0].resolve(reply("Obsolete"));
      await Promise.resolve();
      expect(view.structuredAnswersFormatted).to.include("Where");
      expect(view.structuredAnswersFormatted).not.to.include("Confidential");
      expect(view.structuredAnswerSummary).not.to.include("Obsolete");
      expect(view.post.public_data!.structuredAnswersJson![1].value).to.equal("Reykjavík");

      view.language = "es";
      await view.updateComplete;
      requests[2].resolve([["Wrong length"], []]);
      await Promise.resolve();
      expect(view.structuredAnswerSummary).to.include("Reykjavík");
      expect(view.structuredAnswerSummary).not.to.include("New idea");
    } finally {
      window.serverApi.getSurveyTranslations = original;
    }
  });

  it("maps server labels for mixed-case types without consuming the next question as a choice", () => {
    const questions = [
      { type: "Radios", text: "One", radioButtons: [{ text: "A" }] },
      { type: "checkboxes", text: "Two", checkboxes: [{ text: "B" }] },
      { type: "dropDown", text: "Three", dropdownOptions: [{ text: "C" }] },
      { type: "CHECKBOXES", text: "Four", checkboxes: [{ text: "D" }] },
      { type: "textField", text: "Five" },
    ] as YpStructuredQuestionData[];
    // Both group translation routes append choices only for exact lowercase types.
    const labels = ["Uno", "Dos", "Opción B", "Tres", "Cuatro", "Cinco"];
    expect(YpSurveyHelpers.getQuestionLengthWithSubOptions(questions)).to.equal(labels.length);
    const result = YpSurveyHelpers.translatedQuestions(questions, labels)!;
    expect(result.map(q => q.text)).to.deep.equal(["Uno", "Dos", "Tres", "Cuatro", "Cinco"]);
    expect(result[0].radioButtons?.[0].text).to.equal("A");
    expect(result[1].checkboxes?.[0]).to.deep.include({ text: "Opción B", originalText: "B" });
    expect(result[2].dropdownOptions?.[0].text).to.equal("C");
    expect(result[3].checkboxes?.[0].text).to.equal("D");
    expect(YpSurveyHelpers.translatedQuestions(questions, labels.slice(1))).to.equal(undefined);
    expect(YpSurveyHelpers.translatedQuestions(questions, [...labels, "extra"])).to.equal(undefined);
  });

  it("shows translated post answers when a mixed-case radio has no translated choices", async () => {
    const post = idea(66);
    Object.assign(post.Group.configuration.structuredQuestionsJson![1], { type: "Radios" });
    const original = window.serverApi.getSurveyTranslations;
    window.serverApi.getSurveyTranslations = async () => [
      ["Hidden", "Where", "Number", "Agree"], ["Private", "City centre", "0", "false"],
    ];
    try {
      const view = await fixture<YpPostListItem>(html`<yp-post-list-item .post=${post}></yp-post-list-item>`);
      view.autoTranslate = true;
      await view.updateComplete;
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(view.structuredAnswerSummary).to.include("Where: City centre");
      expect(view.structuredAnswerSummary).to.include("Number: 0");
      expect(view.structuredAnswerSummary).not.to.include("Private");
    } finally {
      window.serverApi.getSurveyTranslations = original;
    }
  });

  it("maps all types of choice without modifying the form or shifting later questions", () => {
    const questions: YpStructuredQuestionData[] = [
      { type: "radios", text: "One", radioButtons: [{ text: "a" }] },
      { type: "checkboxes", text: "Two", checkboxes: [{ text: "b" }, { text: "c" }] },
      { type: "dropdown", text: "Three", dropdownOptions: [{ text: "d", isSpecify: true }] },
    ];
    const labels = ["Uno", "A", "Dos", "B", "C", "Tres", "D"];
    const result = YpSurveyHelpers.translatedQuestions(questions, labels)!;
    expect(result.map(question => question.text)).to.deep.equal(["Uno", "Dos", "Tres"]);
    expect(result[1].checkboxes?.[1].originalText).to.equal("c");
    expect(result[2].dropdownOptions?.[0]).to.deep.include({ text: "D", isSpecify: true });
    expect(questions[0].radioButtons?.[0].text).to.equal("a");
    expect(YpSurveyHelpers.translatedQuestions(questions, labels.slice(1))).to.equal(undefined);
  });

  for (const sharedId of [false, true]) {
    it(`requires fresh radio and checkbox answers after switching registration segments (shared IDs: ${sharedId})`, async () => {
      const group = YpTestHelpers.getGroup();
      group.configuration.registrationQuestionsJson = ["North", "South"].flatMap(segmentName => [
        { type: "segment", uniqueId: segmentName, text: segmentName, segmentName },
        { type: "radios", uniqueId: sharedId ? "color" : segmentName + "color", text: segmentName + " color",
          segmentName, required: true, radioButtons: [{ text: segmentName + " red" }] },
        { type: "checkboxes", uniqueId: sharedId ? "mode" : segmentName + "mode", text: segmentName + " mode",
          segmentName, required: true, checkboxes: [{ text: segmentName + " bus", isSpecify: true }] },
      ]);
      const form = await fixture<YpRegistrationQuestions>(html`
        <yp-registration-questions .group=${group}></yp-registration-questions>`);
      await form.updateComplete;
      const choose = async (index: number) => {
        form.renderRoot.querySelector<HTMLElement>("#segmentRadio_" + index)!.dispatchEvent(new Event("change"));
        await form.updateComplete;
        const fields = [...form.renderRoot.querySelectorAll<YpStructuredQuestionEdit>("yp-structured-question-edit")];
        expect(fields).to.have.length(2);
        await Promise.all(fields.map(field => field.updateComplete));
        return fields;
      };
      const [radio, boxes] = await choose(0);
      radio.setAnswer("North red");
      boxes.setAnswer(["North bus:Details"]);
      expect(form.validate()).to.equal(true);
      expect(form.getAnswers()).to.eql([{ "North color": "North red" }, { "North mode": "North bus:Details" }]);
      // Label-only updates in the active segment must keep the live answers.
      const translate = window.serverApi.getTranslatedRegistrationQuestions;
      try {
        window.serverApi.getTranslatedRegistrationQuestions = async () => [
          "Nord", "Farbe", "Rot", "Verkehr", "Bus", "Süd", "Farbe", "Rot", "Verkehr", "Bus",
        ];
        group.language = "is";
        form.language = "de";
        form.autoTranslate = true;
        await waitUntil(() => radio.question.text === "Farbe");
        expect(form.getAnswers()).to.eql([{ "North color": "North red" }, { "North mode": "North bus:Details" }]);
      } finally {
        window.serverApi.getTranslatedRegistrationQuestions = translate;
      }
      const fields = await choose(1);
      expect(fields.map(field => field.getAnswer(true))).to.eql([undefined, undefined]);
      expect(form.validate()).to.equal(false);
      expect(form.getAnswers()).to.eql([]);
    });
  }

  for (const nextSegment of ["South", "North"]) {
    it(`requires a new registration choice when another group uses the ${nextSegment} segment`, async () => {
      const group = (id: number, segmentName: string) => {
        const data = YpTestHelpers.getGroup();
        data.id = id;
        data.configuration.registrationQuestionsJson = [
          { type: "segment", text: segmentName, segmentName },
          { uniqueId: "street", type: "textField", text: "Street", segmentName, required: true },
        ];
        return data;
      };
      const form = await fixture<YpRegistrationQuestions>(html`
        <yp-registration-questions .group=${group(1, "North")}></yp-registration-questions>`);
      await form.updateComplete;
      const radio = () => form.$$("#segmentRadio_0") as HTMLInputElement;
      const field = () => form.$$("#structuredQuestionContainer_0") as YpStructuredQuestionEdit;
      const choose = async () => {
        radio().checked = true;
        radio().dispatchEvent(new Event("change"));
        await form.updateComplete;
        await field().updateComplete;
      };
      await choose();
      const previous = field();
      previous.setAnswer("First street");
      expect(form.validate()).to.equal(true);
      form.group = group(2, nextSegment);
      await form.updateComplete;
      expect(form.validate()).to.equal(false);
      expect(form.selectedSegment).to.equal(undefined);
      expect(radio().checked).to.equal(false);
      expect(form.getAnswers()).to.eql([]);
      await choose();
      expect(field()).not.to.equal(previous);
      expect(form.validate()).to.equal(false);
      field().setAnswer("Second street");
      expect(form.validate()).to.equal(true);
      expect(form.getAnswers()).to.eql([{ Street: "Second street" }]);
    });
  }

  it("restores repeated registration labels in order and leaves unmatched questions empty", async () => {
    const group = YpTestHelpers.getGroup();
    group.configuration.registrationQuestionsJson = [
      { uniqueId: "first", type: "textField", text: "Street" },
      { uniqueId: "district", type: "textField", text: "District" },
      { uniqueId: "second", type: "textField", text: "Street" },
      { uniqueId: "third", type: "textField", text: "Street" },
    ];
    const saved = [{ Street: "First" }, { District: "South" }, { Street: "Second" }];
    const form = await fixture<YpRegistrationQuestions>(html`
      <yp-registration-questions .group=${group} .structuredAnswers=${saved}></yp-registration-questions>`);
    const fields = [...form.renderRoot.querySelectorAll<YpStructuredQuestionEdit>("yp-structured-question-edit")];
    await Promise.all(fields.map(field => field.updateComplete));
    expect(fields.map(field => field.getAnswer()?.value)).to.eql(["First", "South", "Second", ""]);
    expect(saved).to.eql([{ Street: "First" }, { District: "South" }, { Street: "Second" }]);
  });

  it("restores shared registration IDs by position within the selected segment", async () => {
    const group = YpTestHelpers.getGroup();
    const segmentName = "North";
    group.configuration.registrationQuestionsJson = [
      { type: "segment", text: "South", segmentName: "South" },
      { uniqueId: "address", type: "textField", text: "Street", segmentName: "South" },
      { type: "segment", text: "North", segmentName },
      { type: "html", text: "Address", segmentName },
      { uniqueId: "address", type: "textField", text: "Street", segmentName },
      { uniqueId: "address", type: "textField", text: "District", segmentName },
      { uniqueId: "address", type: "textField", text: "Street", segmentName },
      { uniqueId: "address", type: "textField", text: "City", segmentName, required: true },
    ];
    const saved = [{ Street: "First" }, { District: "North end" }, { Street: "Second" }];
    const form = await fixture<YpRegistrationQuestions>(html`
      <yp-registration-questions .group=${group} .structuredAnswers=${saved}></yp-registration-questions>`);
    form.$$("#segmentRadio_1")!.dispatchEvent(new Event("change"));
    await form.updateComplete;
    const fields = [...form.renderRoot.querySelectorAll<YpStructuredQuestionEdit>("yp-structured-question-edit")];
    await Promise.all(fields.map(field => field.updateComplete));
    expect(fields.slice(1).map(field => field.getAnswer()?.value)).to.eql(["First", "North end", "Second", ""]);
    expect(form.validate()).to.equal(false);
    fields[4].setAnswer("Example City");
    expect(form.getAnswers()).to.eql([...saved, { City: "Example City" }]);
  });

  it("keeps the live answer for a refreshed group and isolates identical fields across groups", async () => {
    const group = YpTestHelpers.getGroup();
    group.configuration.registrationQuestionsJson = [
      { uniqueId: "street", type: "textField", text: "Street", required: true },
    ];
    const form = await fixture<YpRegistrationQuestions>(html`
      <yp-registration-questions .group=${group} .structuredAnswers=${[{ Street: "Saved" }]}>
      </yp-registration-questions>`);
    const field = () => form.$$("#structuredQuestionContainer_0") as YpStructuredQuestionEdit;
    const original = field();
    expect(form.getAnswers()).to.eql([{ Street: "Saved" }]);
    original.setAnswer("Edited");
    form.group = { ...group };
    await form.updateComplete;
    await field().updateComplete;
    expect(field()).to.equal(original);
    expect(form.getAnswers()).to.eql([{ Street: "Edited" }]);
    form.group = { ...group, id: 2 };
    await form.updateComplete;
    await field().updateComplete;
    expect(field()).not.to.equal(original);
    expect(form.validate()).to.equal(false);
    form.group = { ...group, id: 3 };
    form.structuredAnswers = [{ Street: "Another street" }];
    await form.updateComplete;
    await field().updateComplete;
    expect(form.getAnswers()).to.eql([{ Street: "Another street" }]);
  });

  it("cancels registration translations on group changes and resets the original questions", async () => {
    const original = window.serverApi.getTranslatedRegistrationQuestions;
    const requests: { resolve: (data: unknown) => void; signal?: AbortSignal }[] = [];
    window.serverApi.getTranslatedRegistrationQuestions = (_group, _language, signal) =>
      new Promise(resolve => requests.push({ resolve, signal }));
    const group = YpTestHelpers.getGroup();
    group.language = "is";
    group.configuration.registrationQuestionsJson = [{ type: "textField", text: "Nafn", uniqueId: "name" }];
    try {
      const form = await fixture<YpRegistrationQuestions>(html`
        <yp-registration-questions .group=${group}></yp-registration-questions>`);
      form.autoTranslate = true;
      await form.updateComplete;
      form.group = { ...group, id: 28 };
      await form.updateComplete;
      expect(requests[0].signal?.aborted).to.equal(true);
      requests[1].resolve(["Name"]);
      await waitUntil(() => form.structuredQuestions?.[0].text === "Name");
      requests[0].resolve(["Previous"]);
      await Promise.resolve();
      expect(form.structuredQuestions?.[0].text).to.equal("Name");
      form.autoTranslate = false;
      await form.updateComplete;
      expect(form.structuredQuestions?.[0].text).to.equal("Nafn");
    } finally {
      window.serverApi.getTranslatedRegistrationQuestions = original;
    }
  });

  for (const [type, value, choices] of [
    ["Radios", "West", { radioButtons: [{ text: "West" }] }],
    ["checkBox", true, {}],
    ["CHECKBOXES", "East", { checkboxes: [{ text: "East" }, { text: "North" }], maxLength: 1 }],
    ["dropDown", "South", { dropdownOptions: [{ text: "South" }] }],
    ["NumberFIELD", 0, {}],
  ] as const) {
    it(`reads and restores required ${type} answers without changing the supplied schema`, async () => {
      const question = { type, uniqueId: "answer", text: "Required", required: true, ...choices };
      const editor = await fixture<YpStructuredQuestionEdit>(html`
        <yp-structured-question-edit .index=${0} .question=${question}
          .structuredAnswers=${[{ uniqueId: "answer", value }]}>
        </yp-structured-question-edit>`);
      expect(editor.checkValidity()).to.equal(true);
      expect(editor.getAnswer()).to.deep.equal({ uniqueId: "answer", value });
      if (type === "CHECKBOXES") {
        const [first, second] = editor.shadowRoot!.querySelectorAll<HTMLInputElement>("md-checkbox");
        expect(second.disabled).to.equal(true);
        first.checked = false;
        first.dispatchEvent(new Event("change"));
        expect(editor.checkValidity()).to.equal(false);
        expect(second.disabled).to.equal(false);
        second.checked = true;
        second.dispatchEvent(new Event("change"));
        expect(editor.getAnswer()?.value).to.equal("North");
      }
      expect(question.type).to.equal(type);
    });
  }

  it("keeps the original value when translating mixed-case options", async () => {
    const question = { type: "Radios", uniqueId: "choice", text: "Choice", radioButtons: [{ text: "Yes" }] };
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .index=${0} .question=${question}></yp-structured-question-edit>`);
    const radio = editor.$$("#structuredQuestionRadioGroup_0_0") as HTMLInputElement;
    radio.checked = true;
    radio.dispatchEvent(new Event("change"));
    expect(editor.getAnswer()?.value).to.equal("Yes");
    const translated = YpSurveyHelpers.translatedQuestions([editor.question], ["Val", "Já"])!;
    expect(translated[0].radioButtons?.[0].text).to.equal("Já");
    editor.question = { ...translated[0], type: "radios" };
    await editor.updateComplete;
    expect(editor.getAnswer()?.value).to.equal("Yes");
  });

  for (const type of ["radios", "checkboxes", "dropdown"] as const) {
    it(`restores each ${type} choice by its original value before trying translated labels`, async () => {
      const key = type === "radios" ? "radioButtons" : type === "checkboxes" ? "checkboxes" : "dropdownOptions";
      const question: YpStructuredQuestionData = {
        type, uniqueId: "travel", text: "Mode",
        [key]: [{ text: "Car" }, { text: "Auto" }, { text: "Train" }],
      };
      const saved = type === "checkboxes" ? "Auto,Train" : "Auto";
      const editor = await fixture<YpStructuredQuestionEdit>(html`
        <yp-structured-question-edit .index=${0} .question=${question}
          .structuredAnswers=${[{ uniqueId: "travel", value: saved }]}></yp-structured-question-edit>`);
      editor.question = YpSurveyHelpers.translatedQuestions([question], ["Verkehr", "Auto", "Wagen", "Bahn"])![0];
      await editor.updateComplete;
      expect(editor.getAnswer()?.value).to.equal(saved);
      const controls = editor.shadowRoot!.querySelectorAll<HTMLInputElement>("md-radio,md-checkbox");
      if (type !== "dropdown") expect([...controls].map(input => input.checked)).to.eql([false, true, type === "checkboxes"]);
      // Older drafts can contain only a translated label. Canonicalize it
      // now so a second translation cannot lose that selection.
      editor.setAnswer("Bahn");
      expect(editor.getAnswer()?.value).to.equal("Train");
      editor.question = YpSurveyHelpers.translatedQuestions([question], ["Transporte", "Coche", "Auto", "Tren"])![0];
      await editor.updateComplete;
      expect(editor.getAnswer()?.value).to.equal("Train");
    });
  }

  it("keeps saved checkbox labels that need an incoming translation to resolve", async () => {
    const question: YpStructuredQuestionData = {
      type: "checkboxes", uniqueId: "travel", text: "Mode",
      checkboxes: [{ text: "Car" }, { text: "Auto" }, { text: "Train" }],
    };
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .index=${0} .question=${question}
        .structuredAnswers=${[{ uniqueId: "travel", value: "Auto,Bahn" }]}></yp-structured-question-edit>`);
    editor.question = YpSurveyHelpers.translatedQuestions([question], ["Verkehr", "Auto", "Wagen", "Bahn"])![0];
    await editor.updateComplete;
    expect(editor.getAnswer()?.value).to.equal("Auto,Train");
    editor.question = YpSurveyHelpers.translatedQuestions([question], ["Transporte", "Coche", "Auto", "Tren"])![0];
    await editor.updateComplete;
    expect(editor.getAnswer()?.value).to.equal("Auto,Train");
  });

  it("attaches a saved explanation to one canonical choice even when a translated label collides", async () => {
    const question: YpStructuredQuestionData = {
      type: "checkboxes", uniqueId: "travel", text: "Mode",
      checkboxes: [{ text: "Auto", isSpecify: true }, { text: "Car", isSpecify: true }],
    };
    const translated = YpSurveyHelpers.translatedQuestions([question], ["Verkehr", "Wagen", "Auto"])![0];
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .index=${0} .question=${translated}
        .structuredAnswers=${[{ uniqueId: "travel", value: "Auto:Taxi" }]}></yp-structured-question-edit>`);
    expect(editor.getAnswer()?.value).to.equal("Auto:Taxi");
    const details = editor.shadowRoot!.querySelectorAll<HTMLInputElement>(".specifyInput");
    expect([...details].map(input => [input.hidden, input.value])).to.eql([[false, "Taxi"], [true, ""]]);
  });

  it("restores a required dropdown and retains the original choice when labels change", async () => {
    const question: YpStructuredQuestionData = {
      type: "dropdown", uniqueId: "area", text: "Area", required: true,
      dropdownOptions: [{ text: "North" }, { text: "South" }],
    };
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .question=${question} .index=${1}></yp-structured-question-edit>`);
    expect(editor.checkValidity()).to.equal(false);
    const select = editor.$$("#structuredQuestion_1") as HTMLSelectElement;
    select.value = "South";
    select.dispatchEvent(new Event("change"));
    expect(editor.checkValidity()).to.equal(true);
    expect(editor.getAnswer()).to.deep.equal({ uniqueId: "area", value: "South" });
    editor.question = YpSurveyHelpers.translatedQuestions([question], ["Zona", "Norte", "Sur"])![0];
    await editor.updateComplete;
    expect(editor.shadowRoot!.textContent).to.include("Sur");
    expect(editor.getAnswer()?.value).to.equal("South");
    editor.structuredAnswers = [{ uniqueId: "area", value: "North" }];
    await editor.updateComplete;
    expect(editor.getAnswer()?.value).to.equal("North");
    expect(question.value).to.equal(undefined);
  });

  for (const type of ["radios", "checkboxes"] as const) {
    it(`keeps uncommitted ${type} detail text when the labels are translated`, async () => {
      const choices = [{ text: "Walk" }, { text: "Other", isSpecify: true }];
      const radio = type === "radios";
      const question: YpStructuredQuestionData = {
        type, uniqueId: "travel", text: "Travel",
        ...(radio ? { radioButtons: choices } : { checkboxes: choices }),
      };
      const editor = await fixture<YpStructuredQuestionEdit>(html`
        <yp-structured-question-edit .index=${0} .question=${question}></yp-structured-question-edit>`);
      const controls = editor.shadowRoot!.querySelectorAll<HTMLInputElement>(radio ? "md-radio" : "md-checkbox");
      for (const control of radio ? [controls[1]] : controls) {
        control.checked = true;
        control.dispatchEvent(new Event("change"));
      }
      const field = editor.$$(".specifyInput") as HTMLInputElement;
      for (const value of ["Bus, after 7:30", ""]) {
        field.value = value;
        field.dispatchEvent(new InputEvent("input", { bubbles: true }));
        editor.question = YpSurveyHelpers.translatedQuestions([question], ["Viaje", "Caminar", "Otro"])![0];
        await editor.updateComplete;
        expect(editor.$$(".specifyInput")).to.equal(field);
        expect(field.hidden).to.equal(false);
        expect(field.value).to.equal(value);
        expect(editor.getAnswer()?.value).to.equal((radio ? "" : "Walk,") + (value ? "Other:Bus after 730" : "Other"));
      }
      editor.structuredAnswers = [{ uniqueId: "travel", value: "Other:Train" }];
      await editor.updateComplete;
      expect(field.value).to.equal("Train");
    });
  }

  it("keeps each checked choice through translation even when the serialized answers are identical", async () => {
    const question: YpStructuredQuestionData = {
      type: "checkboxes", uniqueId: "frequency", text: "How often?",
      checkboxes: [{ text: "Yes, occasionally" }, { text: "A,B" }, { text: "A" }, { text: "B" },
        { text: "Other, explain", isSpecify: true }],
    };
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .index=${0} .question=${question}></yp-structured-question-edit>`);
    const boxes = () => Array.from(editor.shadowRoot!.querySelectorAll<HTMLInputElement>("md-checkbox"));
    const translated = () => YpSurveyHelpers.translatedQuestions([question],
      ["¿Con qué frecuencia?", "Sí, a veces", "Uno, dos", "Uno", "Dos", "Otro, explique"])![0];
    for (const selected of [[0, 1, 4], [0, 2, 3, 4]]) {
      boxes().forEach((box, index) => {
        box.checked = selected.includes(index);
        box.dispatchEvent(new Event("change"));
      });
      const detail = editor.$$(".specifyInput") as HTMLInputElement;
      detail.value = "Weekend";
      detail.dispatchEvent(new InputEvent("input"));
      for (const labels of [translated(), question]) {
        editor.question = labels;
        await editor.updateComplete;
        expect(boxes().map(box => box.checked)).to.eql(boxes().map((_, index) => selected.includes(index)));
        expect(detail.value).to.equal("Weekend");
        expect(editor.getAnswer()?.value).to.equal("Yes, occasionally,A,B,Other, explain:Weekend");
      }
    }
  });

  it("recognizes comma-containing labels when opening a legacy checkbox answer", async () => {
    const question: YpStructuredQuestionData = {
      type: "checkboxes", uniqueId: "frequency", text: "How often?",
      checkboxes: [{ text: "Yes, occasionally" }, { text: "Other, explain", isSpecify: true }, { text: "No" }],
    };
    const value = "Yes, occasionally,Other, explain:Weekends";
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .index=${0} .question=${question}
        .structuredAnswers=${[{ uniqueId: "frequency", value }]}></yp-structured-question-edit>`);
    expect(editor.getAnswer()?.value).to.equal(value);
    expect((editor.$$(".specifyInput") as HTMLInputElement).value).to.equal("Weekends");
  });

  it("round-trips saved choices and enforces the maximum on the actual checkbox controls", async () => {
    const question: YpStructuredQuestionData = {
      type: "checkboxes", uniqueId: "travel", text: "How do you get here?", maxLength: 2,
      checkboxes: [{ text: "Walk" }, { text: "Cycle" }, { text: "Other", isSpecify: true }],
    };
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .index=${0} .question=${question}
        .structuredAnswers=${[{ uniqueId: "travel", value: "Walk,Other:Bus" }]}>
      </yp-structured-question-edit>`);
    const boxes = editor.shadowRoot!.querySelectorAll<HTMLInputElement>("md-checkbox");
    expect(editor.getAnswer()?.value).to.equal("Walk,Other:Bus");
    expect(boxes[1].disabled).to.equal(true);
    boxes[0].checked = false;
    boxes[0].dispatchEvent(new Event("change"));
    expect(boxes[1].disabled).to.equal(false);
    expect(editor.getAnswer()?.value).to.equal("Other:Bus");
    editor.question = YpSurveyHelpers.translatedQuestions([question], ["Viaje", "Caminar", "Bici", "Otro"])![0];
    await editor.updateComplete;
    expect(editor.getAnswer()?.value).to.equal("Other:Bus");
    expect(boxes[0].checked).to.equal(false);
    boxes[2].checked = false;
    boxes[2].dispatchEvent(new Event("change"));
    expect(editor.$$("#structuredQuestion_0_2_checkboxOther")!.hidden).to.equal(true);
    expect(editor.getAnswer()).to.equal(undefined);
  });

  it("restores numeric zero and false without mutating the shared question", async () => {
    const quantity = { type: "numberField", uniqueId: "count", text: "How many?", required: true };
    const editor = await fixture<YpStructuredQuestionEdit>(html`
      <yp-structured-question-edit .question=${quantity} .index=${2}
        .structuredAnswers=${[{ uniqueId: "count", value: 0 }, { uniqueId: "accept", value: false }]}>
      </yp-structured-question-edit>`);
    expect(editor.getAnswer()?.value).to.equal(0);
    expect(editor.checkValidity()).to.equal(true);
    expect(quantity.type).to.equal("numberField");
    editor.question = { uniqueId: "accept", text: "Confirm", type: "checkbox", required: true };
    await editor.updateComplete;
    expect(editor.getAnswer()?.value).to.equal(false);
    expect(editor.checkValidity()).to.equal(false);
    editor.setAnswer(true);
    expect(editor.checkValidity()).to.equal(true);
    editor.setAnswer("false");
    expect(editor.getAnswer()?.value).to.equal(false);
  });
});
