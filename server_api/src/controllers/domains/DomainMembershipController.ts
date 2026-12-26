import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { Domain, User } from "../../models/instances.js";

import { membershipActions } from "../shared/MembershipActions.js";

const change = membershipActions("domainId", (id) =>
  models.Domain.findByPk(id),
);
export class DomainMembershipController {
  static readonly removeAdmin = change("id", async (domain, user) => {
    await domain.removeDomainAdmin(user);
  });
  static readonly addAdmin = change("email", async (domain, user) => {
    await domain.addDomainAdmin(user);
  });
  private static async remove(domain: Domain, user: User) {
    await domain.removeDomainUser(user);
    if ((domain.counter_users ?? 0) > 0)
      await domain.decrement("counter_users");
  }
  static readonly removeUser = change("id", DomainMembershipController.remove);
  static readonly removeWithContent = change(
    "id",
    async (domain, user, req) => {
      await domain.removeDomainUser(user);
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
