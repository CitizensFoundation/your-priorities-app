import type { Database } from "../../models/types.js";
import { type Args, positiveInt, CommandError, runText } from "../command.js";
import { csv } from "../reports/csv.js";
import { inPost } from "../reports/scope.js";
export async function ratingDistribution(db: Database, [value]: Args) {
  const communityId = positiveInt(value, "community ID");
  const community = await db.Community.findByPk(communityId, {
    attributes: ["name"],
  });
  if (!community) throw new CommandError("Community not found");
  const ratings = await db.Rating.findAll({
    attributes: ["value"],
    include: [inPost(db, { communityId })],
  });
  const counts = [1, 2, 3, 4].map((min) => [
    min + "+",
    ratings.filter((row) => row.value >= min && row.value < min + 1).length,
  ]);
  return csv(
    ["Rating value", "Vote count"],
    counts,
    "Vote distribution report for " + community.name,
  );
}
if (import.meta.main) await runText(ratingDistribution);
