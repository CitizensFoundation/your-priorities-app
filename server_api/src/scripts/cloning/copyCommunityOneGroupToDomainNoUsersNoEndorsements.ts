import type { Database } from "../../models/types.js";
import { type Args, positiveInt, runCommand } from "../command.js";

export async function copyCommunityOneGroupToDomainNoUsersNoEndorsements(
  _db: Database,
  [community, group, domain]: Args,
) {
  const { copyCommunityNoUsersNoEndorsementsOneGroup } =
    await import("../../utils/copy_utils.js");
  const result = await copyCommunityNoUsersNoEndorsementsOneGroup(
    positiveInt(community, "community ID"),
    positiveInt(group, "group ID"),
    positiveInt(domain, "domain ID"),
  );
  return result.id;
}
if (import.meta.main)
  await runCommand(copyCommunityOneGroupToDomainNoUsersNoEndorsements);
