import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class CommunityBulkRemovalController {
  static readonly admins: ApiHandler = (req, res) => {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-community-admins",
        userIds: req.body.userIds,
        communityId: req.params.communityId,
      },
      "high",
    );
    log.info("Remove many community admins started", {
      context: "remove_many_admins",
      communityId: req.params.communityId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly promoters: ApiHandler = (req, res) => {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-community-promoters",
        userIds: req.body.userIds,
        communityId: req.params.communityId,
      },
      "high",
    );
    log.info("Remove many community promoters started", {
      context: "remove_many_promoters",
      communityId: req.params.communityId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly usersAndContent: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-community-users-and-delete-content",
        userIds: req.body.userIds,
        communityId: req.params.communityId,
      },
      "high",
    );
    log.info("Remove many and delete many community users content", {
      context: "remove_many_users_and_delete_content",
      communityId: req.params.communityId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly users: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-community-users",
        userIds: req.body.userIds,
        communityId: req.params.communityId,
      },
      "high",
    );
    log.info("Remove many community admins started", {
      context: "remove_many_users",
      communityId: req.params.communityId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };
}
