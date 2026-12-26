import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { Community, User } from "../../models/instances.js";

import { membershipActions } from "../shared/MembershipActions.js";

const change = membershipActions("communityId", (id) =>
  models.Community.findByPk(id, {
    attributes: models.Community.defaultAttributesPublic,
  }),
);
export class CommunityMembershipController {
  static readonly leave = change(
    "self",
    async (community, user) => {
      await community.removeCommunityUser(user);
    },
    false,
  );
  static readonly join = change(
    "self",
    async (community, user) => {
      await community.addCommunityUser(user);
    },
    true,
  );
  static readonly removeAdmin = change("id", async (community, user) => {
    await community.removeCommunityAdmin(user);
  });
  static readonly removePromoter = change("id", async (community, user) => {
    await community.removeCommunityPromoter(user);
  });
  static readonly addAdmin = change("email", async (community, user) => {
    await community.addCommunityAdmin(user);
  });
  static readonly addPromoter = change("email", async (community, user) => {
    await community.addCommunityPromoter(user);
  });
  private static async remove(community: Community, user: User) {
    await community.removeCommunityUser(user);
    if ((community.counter_users ?? 0) > 0)
      await community.decrement("counter_users");
  }
  static readonly removeUser = change(
    "id",
    CommunityMembershipController.remove,
  );
  static readonly removeWithContent = change(
    "id",
    async (community, user, req) => {
      await CommunityMembershipController.remove(community, user);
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
