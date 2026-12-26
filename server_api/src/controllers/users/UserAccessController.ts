import type { ApiHandler } from "../../httpTypes.js";
import { loadRights, type Role } from "./rights.js";
import { userError } from "./responses.js";

function access(role: Role, named = false): ApiHandler {
  return async (req, res) => {
    if (!req.isAuthenticated() || !req.user) return res.send("0");
    try {
      res.send(await loadRights(req.user.id, role, named, !!req.query.getAll));
    } catch (error) {
      userError(res, "access", error);
    }
  };
}

export class UserAccessController {
  static readonly promoterRights = access("Promoters");
  static readonly adminRights = access("Admins");
  static readonly adminRightsWithNames = access("Admins", true);
  static readonly memberships = access("Users");
  static readonly membershipsWithNames = access("Users", true);
}
