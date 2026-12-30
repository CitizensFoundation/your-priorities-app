import { randomUUID } from "node:crypto";
import { Pairwise } from "../../../controllers/allOurIdeas/pairwise.js";
import { targetId } from "../content/target.js";
import { type ReportBuilder, progress } from "./commonUtils.js";
import { spreadsheet, workbook } from "./workbook.js";

interface Votes {
  winning_votes: AoiVoteData[];
  losing_votes: AoiVoteData[];
}

function voteRow(vote: AoiVoteData) {
  return [
    vote.id,
    vote.voter_id,
    vote.question_id,
    vote.prompt_id,
    vote.choice_id,
    vote.loser_choice_id,
    vote.created_at,
    vote.updated_at,
    vote.time_viewed,
    vote.tracking?.utm_source,
    vote.tracking?.utm_campaign,
    vote.tracking?.utm_medium,
    vote.tracking?.utm_content,
  ];
}

// Keep the historical ordered-pair Elo pass. Indexing wins avoids repeatedly
// scanning every vote for every pair of choices.
function eloRatings(ids: number[], wins: Map<number, Map<number, number>>) {
  const ratings = new Map<number, number>(ids.map((id) => [id, 1000]));
  for (const left of ids)
    for (const right of ids) {
      if (left === right) continue;
      const a = wins.get(left)?.get(right) ?? 0;
      const b = wins.get(right)?.get(left) ?? 0;
      if (!a && !b) continue;
      const first = ratings.get(left)!,
        second = ratings.get(right)!;
      const expected = 1 / (1 + 10 ** ((second - first) / 400));
      const adjustment = 32 * (a / (a + b) - expected);
      ratings.set(left, first + adjustment);
      ratings.set(right, second - adjustment);
    }
  return ratings;
}

export const exportChoiceVotes: ReportBuilder = async (job) => {
  const questionId = targetId(job.questionId, "questionId");
  const api = new Pairwise();
  const filter = new URLSearchParams();
  if (job.utmSource) filter.set("utm_source", job.utmSource);
  const query = new URLSearchParams({
    include_inactive: "true",
    show_all: "true",
  });
  if (job.utmSource) query.set("utm_source", job.utmSource);
  const choices = await api.choices(questionId, "?" + query);
  const book = workbook();
  const rows = book.addWorksheet("Choices");
  const winning = book.addWorksheet("Winning Votes");
  const losing = book.addWorksheet("Losing Votes");
  rows.addRow([
    "Id",
    "Question Id",
    "Wins",
    "Losses",
    "Votes",
    "Score",
    "Data",
    "Elo Rating",
    "Seed",
  ]);
  for (const page of [winning, losing])
    page.addRow([
      "Id",
      "Voter Id",
      "Question Id",
      "Prompt Id",
      "Choice Id",
      "Loser Choice Id",
      "Created At",
      "Updated At",
      "Time Viewed",
      "UTM Source",
      "UTM Campaign",
      "UTM Medium",
      "UTM Content",
    ]);
  const wins = new Map<number, Map<number, number>>();
  let last = 5;
  for (const [index, choice] of choices.entries()) {
    const suffix = filter.size ? "?" + filter : "";
    const votes = await api.json<Votes>(
      `/questions/${questionId}/choices/${choice.id}/show_votes.json${suffix}`,
    );
    const against = new Map<number, number>();
    wins.set(choice.id, against);
    for (const vote of votes.winning_votes) {
      winning.addRow(voteRow(vote));
      const other = vote.loser_choice_id;
      if (other != null) against.set(other, (against.get(other) ?? 0) + 1);
    }
    for (const vote of votes.losing_votes) losing.addRow(voteRow(vote));
    rows.addRow([
      choice.id,
      questionId,
      choice.wins,
      choice.losses,
      choice.wins + choice.losses,
      Math.round(choice.score),
      choice.data?.content ?? "",
      "N/A",
      choice.user_created ? "User" : "Seed",
    ]);
    const percent = 5 + (65 * (index + 1)) / choices.length;
    if (percent - last >= 5) {
      await progress(job.jobId, percent);
      last = percent;
    }
  }
  const ratings = eloRatings(
    choices.map((choice) => choice.id),
    wins,
  );
  for (const [index, choice] of choices.entries())
    rows.getCell("H" + (index + 2)).value = Math.round(ratings.get(choice.id)!);
  return spreadsheet(book, `choice_votes_${randomUUID()}.xlsx`, job.exportType);
};
