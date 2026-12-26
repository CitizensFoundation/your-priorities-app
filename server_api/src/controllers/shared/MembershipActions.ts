import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import type { User } from "../../models/instances.js";
import log from "../../utils/loggerTs.js";

type Target = "self" | "email" | "id";
type Change<T> = (
  collection: T,
  user: User,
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
            attributes: ["id", "email", "name", "created_at"],
          }),
        ]);
        if (!collection || !user) return res.sendStatus(404);
        await apply(collection, user, req);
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
