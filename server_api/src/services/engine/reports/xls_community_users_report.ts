import type ExcelJS from "exceljs";
import { Op } from "sequelize";
import models from "../../../models/index.cjs";
import type { Community, Group } from "../../../models/instances.js";
import { targetId } from "../content/target.js";
import { progress, type ReportBuilder } from "./commonUtils.js";
import { sheet, workbook, spreadsheet, reportName } from "./workbook.js";
import { registrationColumns, registrationAnswers } from "./registration.js";

async function addMembers(
  book: ExcelJS.Workbook,
  owner:
    | Pick<Community, "id" | "name" | "configuration" | "getCommunityUsers">
    | Pick<Group, "id" | "name" | "configuration" | "getGroupUsers">,
) {
  const community = "getCommunityUsers" in owner;
  const registration = registrationColumns(
    owner.configuration?.registrationQuestionsJson,
  );
  const page = sheet(
    book,
    `${community ? "Community" : "Group"} Users ${owner.id} ${owner.name}`,
    [
      { header: "User Id", key: "id", width: 10 },
      { header: "Created at", key: "createdAt", width: 15 },
      { header: "Name", key: "name", width: community ? 30 : 35 },
      { header: "National Id", key: "ssn", width: 15 },
      { header: "Email", key: "email", width: 40 },
      ...registration,
    ],
  );

  let cursor = 0;
  const limit = 500;
  for (;;) {
    const options = {
      attributes: [
        "id",
        "email",
        "ssn",
        "name",
        "private_profile_data",
        "created_at",
      ] as const,
      joinTableAttributes: [],
      where: { id: { [Op.gt]: cursor } },
      order: [["id", "ASC"]] as const,
      limit,
    };
    const users = community
      ? await owner.getCommunityUsers(options)
      : await owner.getGroupUsers(options);
    for (const user of users) {
      page.addRow({
        id: user.id,
        name: user.name,
        email: user.email,
        ssn: user.ssn,
        createdAt: user.created_at,
        ...registrationAnswers(registration, user),
      });
      cursor = user.id;
    }
    if (users.length < limit) break;
  }
}

export const createXlsCommunityUsersReport: ReportBuilder = async (job) => {
  const community = await models.Community.findByPk(
    targetId(job.communityId, "communityId"),
    {
      attributes: ["id", "name", "configuration"],
      rejectOnEmpty: true,
    },
  );
  const groups = await community.getGroups({
    attributes: ["id", "name", "configuration"],
    order: [["id", "asc"]],
  });
  const book = workbook();
  await addMembers(book, community);
  await progress(job.jobId, 15);
  let last = 15;
  for (const [index, group] of groups.entries()) {
    await addMembers(book, group);
    const percent = 15 + (55 * (index + 1)) / groups.length;
    if (percent - last >= 5) {
      await progress(job.jobId, percent);
      last = percent;
    }
  }
  return spreadsheet(
    book,
    reportName(
      "Community_Users_Export_" + community.id,
      community.name,
      job.jobId,
      "xlsx",
    ),
  );
};
