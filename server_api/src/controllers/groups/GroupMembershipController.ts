import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import type { Group } from "../../models/instances.js";

import {
  membershipActions,
  type MembershipCounter,
} from "../shared/MembershipActions.js";

const change = membershipActions("groupId", (id) =>
  models.Group.findByPk(id, {
    attributes: models.Group.defaultAttributesPublic,
  }),
);
export class GroupMembershipController {
  static readonly leave = change(
    "self",
    async (group, userId) => {
      await group.removeGroupUser(userId);
    },
    false,
  );
  static readonly join = change(
    "self",
    async (group, userId) => {
      await group.addGroupUser(userId);
    },
    true,
  );
  static readonly removeAdmin = change("id", async (group, userId) => {
    await group.removeGroupAdmin(userId);
  });
  static readonly removePromoter = change("id", async (group, userId) => {
    await group.removeGroupPromoter(userId);
  });
  static readonly addAdmin = change("email", async (group, userId) => {
    await group.addGroupAdmin(userId);
  });
  static readonly addPromoter = change("email", async (group, userId) => {
    await group.addGroupPromoter(userId);
  });
  private static async remove(
    group: Pick<Group, "removeGroupUser"> & MembershipCounter,
    userId: number,
  ) {
    await group.removeGroupUser(userId);
    if ((group.counter_users ?? 0) > 0) await group.decrement("counter_users");
  }
  static readonly removeUser = change("id", GroupMembershipController.remove);
  static readonly removeUserAndContent = change(
    "id",
    async (group, userId, req) => {
      await GroupMembershipController.remove(group, userId);
      queue.add(
        "process-deletion",
        {
          type: "delete-group-user-content",
          userId: req.params.userId,
          groupId: req.params.groupId,
        },
        "high",
      );
    },
  );
  static readonly promotionAccess: ApiHandler = async (req, res) => {
    const user = req.user;
    const access =
      user &&
      "hasPromotionAccess" in user &&
      typeof user.hasPromotionAccess === "function" &&
      (await user.hasPromotionAccess(req.params.groupId));
    res.sendStatus(access ? 200 : 401);
  };
}
