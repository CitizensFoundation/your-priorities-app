import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { Domain } from "../../models/instances.js";

import {
  membershipActions,
  type MembershipCounter,
} from "../shared/MembershipActions.js";

const change = membershipActions("domainId", (id) =>
  models.Domain.findByPk(id),
);
export class DomainMembershipController {
  static readonly removeAdmin = change("id", async (domain, userId) => {
    await domain.removeDomainAdmin(userId);
  });
  static readonly addAdmin = change("email", async (domain, userId) => {
    await domain.addDomainAdmin(userId);
  });
  private static async remove(
    domain: Pick<Domain, "removeDomainUser"> & MembershipCounter,
    userId: number,
  ) {
    await domain.removeDomainUser(userId);
    if ((domain.counter_users ?? 0) > 0)
      await domain.decrement("counter_users");
  }
  static readonly removeUser = change("id", DomainMembershipController.remove);
  static readonly removeWithContent = change(
    "id",
    async (domain, userId, req) => {
      await domain.removeDomainUser(userId);
      queue.add(
        "process-deletion",
        {
          type: "delete-domain-user-content",
          userId: req.params.userId,
          domainId: req.params.domainId,
        },
        "high",
      );
    },
  );
}
