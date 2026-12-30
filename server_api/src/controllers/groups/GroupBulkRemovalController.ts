import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class GroupBulkRemovalController {
  static readonly admins: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-group-admins",
        userIds: req.body.userIds,
        groupId: req.params.groupId,
      },
      "high",
    );
    log.info("Remove many admins started", {
      context: "remove_many_admins",
      groupId: req.params.groupId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly promoters: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-group-promoters",
        userIds: req.body.userIds,
        groupId: req.params.groupId,
      },
      "high",
    );
    log.info("Remove many promoters started", {
      context: "remove_many_promoters",
      groupId: req.params.groupId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly usersAndContent: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-group-users-and-delete-content",
        userIds: req.body.userIds,
        groupId: req.params.groupId,
      },
      "high",
    );
    log.info("Remove many and delete many users content", {
      context: "remove_many_users_and_delete_content",
      groupId: req.params.groupId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly users: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-group-users",
        userIds: req.body.userIds,
        groupId: req.params.groupId,
      },
      "high",
    );
    log.info("Remove many admins started", {
      context: "remove_many_users",
      groupId: req.params.groupId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };
}
