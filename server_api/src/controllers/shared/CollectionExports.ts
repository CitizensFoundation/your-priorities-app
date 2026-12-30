import moment from "moment";
import sanitizeFilename from "sanitize-filename";
import models from "../../models/index.cjs";
import { usersCsv, loginsCsv } from "../../services/engine/reports/csv.js";
import { action } from "./action.js";

export class CollectionExports {
  static csv(scope: "domain" | "community", kind: "logins" | "users") {
    return action(scope, "export " + kind, async (req, res) => {
      const attributes = ["id", "name"] as const;
      const record =
        scope === "domain"
          ? await models.Domain.findByPk(req.params.domainId, { attributes })
          : await models.Community.findByPk(req.params.communityId, {
              attributes,
            });
      if (!record) return res.sendStatus(404);
      const data =
        kind === "users" && "getCommunityUsers" in record
          ? await usersCsv(record)
          : await loginsCsv(
              scope === "domain"
                ? { domain_id: record.id }
                : { community_id: record.id },
            );
      const name = sanitizeFilename(record.name).replace(/ /g, "");
      const filename =
        [
          kind,
          "export_for",
          scope,
          "id",
          record.id,
          name,
          moment().format("DD_MM_YY_HH_mm"),
        ].join("_") + ".csv";
      res.attachment(filename).send(data);
    });
  }
}
