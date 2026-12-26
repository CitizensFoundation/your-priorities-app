import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import log from "../../utils/loggerTs.js";
import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import type { Group, User } from "../../models/instances.js";

type Change = (group: Group, user: User, request: YpRequest) => Promise<void>;

export class GroupMembershipController {
  private static change(
    target: "self" | "email" | "id",
    apply: Change,
    membershipValue?: boolean,
  ): ApiHandler {
    return async (req, res) => {
      const { groupId, userId, email } = req.params;
      if (target === "self" && !req.user) return res.sendStatus(401);
      try {
        const [group, user] = await Promise.all([
          models.Group.findOne({
            where: { id: groupId },
            attributes: models.Group.defaultAttributesPublic,
          }),
          models.User.findOne({
            where:
              target === "email"
                ? { email }
                : { id: target === "self" ? req.user?.id : userId },
            attributes: ["id", "email", "name", "created_at"],
          }),
        ]);
        if (!group || !user) return res.sendStatus(404);
        await apply(group, user, req);
        if (membershipValue !== undefined)
          res.send({ membershipValue, name: group.name });
        else res.sendStatus(200);
      } catch (error) {
        log.error("Could not change group membership", {
          error,
          groupId,
          userId,
        });
        res.sendStatus(500);
      }
    };
  }

  static readonly leave = GroupMembershipController.change(
    "self",
    async (group, user) => {
      await group.removeGroupUser(user);
    },
    false,
  );
  static readonly join = GroupMembershipController.change(
    "self",
    async (group, user) => {
      await group.addGroupUser(user);
    },
    true,
  );
  static readonly removeAdmin = GroupMembershipController.change(
    "id",
    async (group, user) => {
      await group.removeGroupAdmin(user);
    },
  );
  static readonly removePromoter = GroupMembershipController.change(
    "id",
    async (group, user) => {
      await group.removeGroupPromoter(user);
    },
  );
  static readonly addAdmin = GroupMembershipController.change(
    "email",
    async (group, user) => {
      await group.addGroupAdmin(user);
    },
  );
  static readonly addPromoter = GroupMembershipController.change(
    "email",
    async (group, user) => {
      await group.addGroupPromoter(user);
    },
  );
  private static async remove(group: Group, user: User) {
    await group.removeGroupUser(user);
    if ((group.counter_users ?? 0) > 0) await group.decrement("counter_users");
  }
  static readonly removeUser = GroupMembershipController.change(
    "id",
    GroupMembershipController.remove,
  );
  static readonly removeUserAndContent = GroupMembershipController.change(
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
