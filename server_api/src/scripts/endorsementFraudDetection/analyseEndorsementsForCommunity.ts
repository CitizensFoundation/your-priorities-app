import type { Database } from "../../models/types.js";
import { type Args, runText } from "../command.js";
import type { Endorsement } from "../../models/instances.js";
import { csvRow } from "../../utils/csv.js";
import { postScope, section, duplicateKey } from "./grouping.js";
import { createdOrder } from "../reports/csv.js";
export async function analyseEndorsementsForCommunity(
  db: Database,
  [community, group]: Args,
) {
  const votes = await db.Endorsement.findAll({
    attributes: [
      "id",
      "created_at",
      "value",
      "post_id",
      "user_id",
      "user_agent",
      "ip_address",
      "data",
    ],
    include: [
      { model: db.User, attributes: ["email"], required: false },
      postScope(db, community, group),
    ],
    order: createdOrder,
  });
  const header = [
    "Method",
    "E Id",
    "E Value",
    "Date",
    "Browser Id",
    "Fingerprint Id",
    "IP Address",
    "User Id",
    "User Email",
    "Post Id",
    "Post Name",
    "User Agent",
  ];
  const detail = (row: Endorsement) => [
    "",
    row.id,
    row.value,
    row.created_at.toISOString(),
    row.data?.browserId,
    row.data?.browserFingerprint,
    row.ip_address,
    row.user_id,
    row.User?.email,
    row.post_id,
    row.Post?.name,
    row.user_agent,
  ];
  return (
    csvRow(header) +
    section(
      "Top votes from IP, User agent, Post Id",
      votes,
      duplicateKey,
      detail,
      header.length,
      2,
    ) +
    section(
      "Top votes from IPs",
      votes,
      (row) => [row.ip_address],
      detail,
      header.length,
      11,
    )
  );
}
if (import.meta.main) await runText(analyseEndorsementsForCommunity);
