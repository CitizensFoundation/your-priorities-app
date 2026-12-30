import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";

export interface MembershipCounter {
  counter_users: number | null;
  decrement(field: "counter_users"): Promise<unknown>;
}

type Target = "self" | "email" | "id";
type Change<T> = (
  collection: T,
  userId: number,
  request: YpRequest,
) => Promise<void>;

/** Load the requested collection and user before applying a scoped change. */
export function membershipActions<T extends { name: string }>(
  key: string,
  load: (id: string) => Promise<T | null>,
) {
  return (
      target: Target,
      apply: Change<T>,
      membershipValue?: boolean,
    ): ApiHandler =>
    async (req, res) => {
      const { userId, email } = req.params;
      const collectionId = req.params[key];
      if (target === "self" && !req.user) return res.sendStatus(401);
      try {
        const [collection, user] = await Promise.all([
          load(collectionId),
          models.User.findOne({
            where:
              target === "email"
                ? { email }
                : { id: target === "self" ? req.user?.id : userId },
            attributes: ["id"],
          }),
        ]);
        if (!collection || !user) return res.sendStatus(404);
        await apply(collection, user.id, req);
        if (membershipValue !== undefined)
          res.send({ membershipValue, name: collection.name });
        else res.sendStatus(200);
      } catch (error) {
        log.error("Could not change membership", {
          error,
          [key]: collectionId,
          userId,
        });
        res.sendStatus(500);
      }
    };
}
