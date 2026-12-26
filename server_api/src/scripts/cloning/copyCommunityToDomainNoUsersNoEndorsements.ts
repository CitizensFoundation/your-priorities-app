import type { Database } from "../../models/types.js";
import { type Args, positiveInt, runCommand } from "../command.js";

export async function copyCommunityToDomainNoUsersNoEndorsements(
  _db: Database,
  [community, domain]: Args,
) {
  const { copyCommunityNoUsersNoEndorsements } =
    await import("../../utils/copy_utils.js");
  const result = await copyCommunityNoUsersNoEndorsements(
    positiveInt(community, "community ID"),
    positiveInt(domain, "domain ID"),
  );
  return result.id;
}
if (import.meta.main)
  await runCommand(copyCommunityToDomainNoUsersNoEndorsements);
