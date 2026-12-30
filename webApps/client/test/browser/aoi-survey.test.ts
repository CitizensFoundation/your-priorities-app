import { aTimeout, expect, fixture, html, waitUntil } from "@open-wc/testing";
import { YpTestHelpers } from "../../src/common/test/setup-app.js";
import type { AoiSurvey } from "../../src/allOurIdeas/aoi-survey.js";
import type { AoiSurveyVoting } from "../../src/allOurIdeas/survey/aoi-survey-voting.js";
import "../../src/allOurIdeas/aoi-survey.js";

before(async () => {
  YpTestHelpers.getFetchMock();
  await YpTestHelpers.setupApp();
});

const nextPair = {
  prompt_id: 12, appearance_lookup: "second", newleft: "Lighting", newright: "Crossing",
  left_choice_id: 3, right_choice_id: 4,
} as AoiVoteResponse;

async function surveyFixture() {
  const survey = await fixture<AoiSurvey>(html`<aoi-survey></aoi-survey>`);
  window.aoiServerApi.getEarlData = async id => ({
    question: { id, name: "Priorities", visitor_votes: 4, votes_count: 9, appearance_id: "first" },
    prompt: { id: 11, left_choice_id: 1, right_choice_id: 2, left_choice_text: "Trees", right_choice_text: "Buses" },
  } as AoiEarlResponse);
  window.aoiServerApi.getResults = async () => [];
  const voting = () => survey.$$("aoi-survey-voting") as AoiSurveyVoting;
  const open = async (id: number) => {
    const group = YpTestHelpers.getGroup();
    group.id = id;
    group.configuration.allOurIdeas = { earl: { active: true, configuration: {} as AoiEarlConfigurationData } };
    survey.collection = group;
    survey.collectionId = id;
    await waitUntil(() => survey.question?.id === id);
    survey.startVoting();
    await survey.updateComplete;
    await voting().updateComplete;
  };
  await open(1);
  return { survey, voting, open };
}

it("keeps a failed vote retryable and advances a skip without counting a vote", async () => {
  const { survey, voting } = await surveyFixture();
  const writes: AoiVoteData[] = [];
  let fail!: (error: Error) => void;
  window.aoiServerApi.postVote = async (_group, _question, _prompt, _locale, data) => {
    writes.push(data);
    if (writes.length === 1) return new Promise((_resolve, reject) => { fail = reject; });
    return nextPair;
  };
  voting().voteForAnswer("left");
  voting().voteForAnswer("right");
  survey.openResults();
  await survey.updateComplete;
  fail(new Error("Connection lost"));
  await aTimeout(0);
  survey.startVoting();
  await survey.updateComplete;
  await waitUntil(() => Boolean(voting().$$('[role="alert"]')));
  expect(voting().promptId).to.equal(11);
  expect(voting().appearanceLookup).to.equal("first");
  expect(voting().$$("#leftAnswerButton")!.hasAttribute("disabled")).to.be.false;
  voting().voteForAnswer("skip");
  await waitUntil(() => voting().promptId === 12);
  expect(voting().$$('[role="alert"]')).to.be.null;
  expect(writes.map(vote => [vote.direction, vote.prompt_id, vote.appearance_lookup]))
    .to.deep.equal([["left", 11, "first"], ["skip", 11, "first"]]);
  expect([survey.totalNumberOfVotes, survey.question.votes_count, survey.question.visitor_votes])
    .to.deep.equal([0, 9, 4]);
});

it("ignores the old survey's confirmation without releasing a new vote on the same prompt ID", async () => {
  const { survey, voting, open } = await surveyFixture();
  const replies: Array<(data: AoiVoteResponse) => void> = [];
  window.aoiServerApi.postVote = () => new Promise(resolve => replies.push(resolve));
  voting().voteForAnswer("left");
  await open(2);
  voting().voteForAnswer("right");
  await survey.updateComplete;
  replies[0](nextPair);
  await aTimeout(0);
  expect(survey.totalNumberOfVotes).to.equal(0);
  expect(voting().promptId).to.equal(11);
  expect(voting().$$("#rightAnswerButton")!.hasAttribute("disabled")).to.be.true;
  replies[1]({ ...nextPair, prompt_id: 23 });
  await waitUntil(() => voting().promptId === 23);
  expect(survey.question.id).to.equal(2);
  expect(survey.totalNumberOfVotes).to.equal(1);
});
