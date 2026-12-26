import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { hasAgentKey } from "../../authorization/access.js";

export async function addAgentFabricUserToSessionIfNeeded(req: YpRequest) {
  const { agentFabricUserId } = req.query;
  if (
    req.user ||
    typeof agentFabricUserId !== "string" ||
    !agentFabricUserId ||
    !hasAgentKey(req)
  )
    return;
  const user = await models.User.findByPk(agentFabricUserId);
  if (user) Object.assign(req, { user });
}
