import { authorizedContributionCommunity } from "../../authorization/access.js";
import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { completed } from "../../utils/callback.js";
import log from "../../utils/loggerTs.js";

// The contribution has committed. A membership failure cannot undo it.
// A new membership must still be allowed when the join locks the group.
export async function updateContributorMembership(
  req: YpRequest,
  groupId: number,
  postId: number | null,
) {
  try {
    await completed((done) =>
      models.Group.addUserToGroupIfNeeded(
        groupId,
        req,
        done,
        undefined,
        async (group, transaction) =>
          !!(await authorizedContributionCommunity(req, group, transaction, {
            type: "create",
          })),
      ),
    );
  } catch (error) {
    log.error("Could not update membership for saved contribution", {
      error,
      postId,
      groupId,
    });
  }
}
