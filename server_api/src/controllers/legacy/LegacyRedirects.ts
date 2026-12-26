import { format } from "node:url";
import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";

type Lookup = (id: string, domainId: number) => Promise<{ id: number } | null>;

export class LegacyRedirects {
  private static redirect(
    type: "post" | "page" | "user",
    lookup: Lookup,
  ): ApiHandler {
    return async (req, res) => {
      try {
        const item = await lookup(req.params.id.split("-")[0], req.ypDomain.id);
        if (!item) return res.sendStatus(404);
        const host = format({ protocol: req.protocol, host: req.get("host") });
        res.redirect(301, host + "/" + type + "/" + item.id);
      } catch (error) {
        log.error("Legacy redirect lookup failed", { type, error });
        res.sendStatus(404);
      }
    };
  }
  static readonly post = LegacyRedirects.redirect("post", (id, domainId) =>
    models.Post.findOne({
      where: { legacy_post_id: id },
      attributes: ["id"],
      include: [
        {
          model: models.Group,
          required: true,
          attributes: ["id"],
          include: [
            {
              model: models.Community,
              required: true,
              attributes: ["id"],
              include: [
                {
                  model: models.Domain,
                  attributes: ["id"],
                  where: { id: domainId },
                  required: true,
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  static readonly page = LegacyRedirects.redirect("page", (id, domainId) =>
    models.Page.findOne({
      attributes: ["id"],
      where: { legacy_page_id: id, legacy_new_domain_id: domainId },
    }),
  );
  static readonly user = LegacyRedirects.redirect("user", (id, domainId) =>
    models.User.findOne({
      attributes: ["id"],
      where: { legacy_user_id: id, legacy_new_domain_id: domainId },
    }),
  );
}
