import models from "../../models/index.cjs";
import type { YpRequest } from "../../httpTypes.js";
import { communityMember } from "../shared/communityQueries.js";

export function getAvailableCommunityFolders(req: YpRequest) {
  if (!req.user) return [];
  return models.Community.findAll({
    where: { is_community_folder: true, domain_id: req.params.domainId },
    attributes: ["id", "name"],
    include: [communityMember("CommunityAdmins", req.user.id)],
  });
}
