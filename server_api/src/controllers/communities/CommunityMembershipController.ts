import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { Community } from "../../models/instances.js";

import {
  membershipActions,
  type MembershipCounter,
} from "../shared/MembershipActions.js";

const change = membershipActions("communityId", (id) =>
  models.Community.findByPk(id, {
    attributes: models.Community.defaultAttributesPublic,
  }),
);
export class CommunityMembershipController {
  static readonly leave = change(
    "self",
    async (community, userId) => {
      await community.removeCommunityUser(userId);
    },
    false,
  );
  static readonly join = change(
    "self",
    async (community, userId) => {
      await community.addCommunityUser(userId);
    },
    true,
  );
  static readonly removeAdmin = change("id", async (community, userId) => {
    await community.removeCommunityAdmin(userId);
  });
  static readonly removePromoter = change("id", async (community, userId) => {
    await community.removeCommunityPromoter(userId);
  });
  static readonly addAdmin = change("email", async (community, userId) => {
    await community.addCommunityAdmin(userId);
  });
  static readonly addPromoter = change("email", async (community, userId) => {
    await community.addCommunityPromoter(userId);
  });
  private static async remove(
    community: Pick<Community, "removeCommunityUser"> & MembershipCounter,
    userId: number,
  ) {
    await community.removeCommunityUser(userId);
    if ((community.counter_users ?? 0) > 0)
      await community.decrement("counter_users");
  }
  static readonly removeUser = change(
    "id",
    CommunityMembershipController.remove,
  );
  static readonly removeWithContent = change(
    "id",
    async (community, userId, req) => {
      await CommunityMembershipController.remove(community, userId);
      queue.add(
        "process-deletion",
        {
          type: "delete-community-user-content",
          userId: req.params.userId,
          communityId: req.params.communityId,
        },
        "high",
      );
    },
  );
}
