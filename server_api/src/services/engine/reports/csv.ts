import moment from "moment";
import models from "../../../models/index.cjs";
import type { Community } from "../../../models/instances.js";
import type { DbId } from "../../../models/methods.js";

import { csvRow } from "../../../utils/csv.js";
export { csvRow };

export async function loginsCsv(
  where: { community_id: DbId } | { domain_id: DbId },
) {
  const rows = await models.AcActivity.findAll({
    where: { ...where, type: "activity.user.login" },
    order: [
      ["created_at", "DESC"],
      ["id", "DESC"],
    ],
    attributes: ["object", "created_at", "user_id"],
    include: [
      {
        model: models.User,
        attributes: ["id", "email", "name"],
        required: false,
      },
    ],
  });
  const csv = ["Date, User id, Name, Email, Method, Department\n"];
  for (const row of rows)
    csv.push(
      csvRow([
        moment(row.created_at).format("DD/MM/YY HH:mm"),
        row.user_id,
        row.User?.name,
        row.User?.email,
        row.object?.loginType,
        row.object?.userDepartment,
      ]),
    );
  return csv.join("");
}

export async function usersCsv(
  community: Pick<Community, "getCommunityUsers">,
) {
  const users = await community.getCommunityUsers({
    attributes: ["id", "email", "name", "ssn"],
    joinTableAttributes: [],
    order: [["id", "asc"]],
  });
  return (
    "User id, Name, Email, Ssn\n" +
    users
      .map((user) => csvRow([user.id, user.name, user.email, user.ssn]))
      .join("")
  );
}
