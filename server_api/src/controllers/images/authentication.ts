import type { ApiHandler } from "../../httpTypes.js";
import { hasAgentKey } from "../../authorization/access.js";
import { addAgentFabricUserToSessionIfNeeded } from "../shared/agentSession.js";

export const isAuthenticated: ApiHandler = async (req, res, next) => {
  if (req.isAuthenticated() && req.user) return next();
  if (hasAgentKey(req) && typeof req.query.agentFabricUserId === "string") {
    await addAgentFabricUserToSessionIfNeeded(req);
    if (req.user && req.user.id === Number(req.query.agentFabricUserId))
      return next();
  }
  res.status(401).send("Unauthorized");
};
