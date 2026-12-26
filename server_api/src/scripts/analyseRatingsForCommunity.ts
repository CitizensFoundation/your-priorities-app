import type { Database } from "../models/types.js";
import { type Args, runText } from "./command.js";
import type { Rating } from "../models/instances.js";
import { csvRow } from "../utils/csv.js";
import { postScope, section } from "./endorsementFraudDetection/grouping.js";
import { createdOrder } from "./reports/csv.js";
export async function analyseRatingsForCommunity(
  db: Database,
  [community, group]: Args,
) {
  const ratings = await db.Rating.findAll({
    attributes: [
      "id",
      "created_at",
      "value",
      "type_index",
      "post_id",
      "user_id",
      "user_agent",
      "ip_address",
    ],
    include: [
      { model: db.User, attributes: ["email"], required: false },
      postScope(db, community, group),
    ],
    order: createdOrder,
  });
  const header = [
    "Method",
    "Rating Id",
    "Value",
    "Date",
    "IP Address",
    "User Id",
    "User Email",
    "Post Id",
    "User Agent",
    "Type Index",
  ];
  const detail = (row: Rating) => [
    "",
    row.id,
    row.value,
    row.created_at.toISOString(),
    row.ip_address,
    row.user_id,
    row.User?.email,
    row.post_id,
    row.user_agent,
    row.type_index,
  ];
  return (
    csvRow(header) +
    section(
      "Top votes from IPs",
      ratings,
      (row) => [row.ip_address],
      detail,
      header.length,
      1,
      25,
    ) +
    section(
      "Top votes from IP & User agent",
      ratings,
      (row) => [row.ip_address, row.user_agent],
      detail,
      header.length,
      1,
      25,
    )
  );
}
if (import.meta.main) await runText(analyseRatingsForCommunity);
