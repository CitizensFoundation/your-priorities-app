import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler, userSummary } from "../../httpTypes.js";

export class DomainBulkRemovalController {
  static readonly admins: ApiHandler = (req, res) => {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-domain-admins",
        userIds: req.body.userIds,
        domainId: req.params.domainId,
      },
      "high",
    );
    log.info("Remove many domain admins started", {
      context: "remove_many_admins",
      domainId: req.params.domainId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly usersAndContent: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-domain-users-and-delete-content",
        userIds: req.body.userIds,
        domainId: req.params.domainId,
      },
      "high",
    );
    log.info("Remove many and delete many domain users content", {
      context: "remove_many_users_and_delete_content",
      domainId: req.params.domainId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };

  static readonly users: ApiHandler = function (req, res) {
    queue.add(
      "process-deletion",
      {
        type: "remove-many-domain-users",
        userIds: req.body.userIds,
        domainId: req.params.domainId,
      },
      "high",
    );
    log.info("Remove many domain admins started", {
      context: "remove_many_users",
      domainId: req.params.domainId,
      user: toJson(userSummary(req.user)),
    });
    res.sendStatus(200);
  };
}
