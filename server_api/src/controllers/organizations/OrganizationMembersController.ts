import models from "../../models/index.cjs";
import { action } from "../shared/action.js";

function membership(change: "add" | "remove") {
  return action("Organization", change, async (req, res) => {
    const [organization, user] = await Promise.all([
      models.Organization.findByPk(req.params.organizationId),
      models.User.findByPk(req.params.userId, { attributes: ["id", "email"] }),
    ]);
    if (!organization || !user) return res.sendStatus(404);
    if (change === "add") await organization.addOrganizationUser(user.id);
    else await organization.removeOrganizationUser(user.id);
    res.send({ email: user.email });
  });
}

export class OrganizationMembersController {
  static readonly add = membership("add");
  static readonly remove = membership("remove");
}
