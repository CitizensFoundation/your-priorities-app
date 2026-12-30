import { clientFields, type ApiHandler } from "../../httpTypes.js";
import { randomBytes } from "node:crypto";
import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import { completed } from "../../utils/callback.js";
import { sendDomainOrError } from "./responses.js";
import { updateDomainProperties } from "./settings.js";

function updateIndex(domainId: number) {
  queue.add(
    "process-similarities",
    { type: "update-collection", domainId },
    "low",
  );
}
export class DomainEditingController {
  private static save(create: boolean): ApiHandler {
    return async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      try {
        const domain = create
          ? models.Domain.build({
              name: req.body.name,
              description: req.body.description,
              ...clientFields(req),
              access: req.body.access || 2,
              default_locale: req.body.defaultLocale || "en",
              domain_name: randomBytes(16).toString("hex"),
            })
          : await models.Domain.findByPk(req.params.id);
        if (!domain) return res.sendStatus(404);
        updateDomainProperties(domain, req);
        await domain.save();
        if (create) {
          await domain.addDomainUser(req.user.id);
          await domain.addDomainAdmin(req.user.id);
        }
        updateIndex(domain.id);
        await completed((done) => domain.setupImages(req.body, done));
        res.send(domain);
      } catch (error) {
        sendDomainOrError(
          res,
          null,
          create ? "create" : "update",
          req.user,
          error,
        );
      }
    };
  }
  static readonly update = DomainEditingController.save(false);
  static readonly create = DomainEditingController.save(true);
  static readonly remove: ApiHandler = async (req, res) => {
    try {
      const domain = await models.Domain.findByPk(req.params.id);
      if (!domain) return res.sendStatus(404);
      await domain.update({ deleted: true });
      updateIndex(domain.id);
      res.sendStatus(200);
    } catch (error) {
      sendDomainOrError(res, null, "delete", req.user, error);
    }
  };
}
