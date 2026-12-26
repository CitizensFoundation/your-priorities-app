import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import type { Group, User } from "../../models/instances.js";

import { membershipActions } from "../shared/MembershipActions.js";

const change = membershipActions("groupId", (id) =>
  models.Group.findByPk(id, {
    attributes: models.Group.defaultAttributesPublic,
  }),
);
export class GroupMembershipController {
  static readonly leave = change(
    "self",
    async (group, user) => {
      await group.removeGroupUser(user);
    },
    false,
  );
  static readonly join = change(
    "self",
    async (group, user) => {
      await group.addGroupUser(user);
    },
    true,
  );
  static readonly removeAdmin = change("id", async (group, user) => {
    await group.removeGroupAdmin(user);
  });
  static readonly removePromoter = change("id", async (group, user) => {
    await group.removeGroupPromoter(user);
  });
  static readonly addAdmin = change("email", async (group, user) => {
    await group.addGroupAdmin(user);
  });
  static readonly addPromoter = change("email", async (group, user) => {
    await group.addGroupPromoter(user);
  });
  private static async remove(group: Group, user: User) {
    await group.removeGroupUser(user);
    if ((group.counter_users ?? 0) > 0) await group.decrement("counter_users");
  }
  static readonly removeUser = change("id", GroupMembershipController.remove);
  static readonly removeUserAndContent = change(
    "id",
    async (group, user, req) => {
      await GroupMembershipController.remove(group, user);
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
