import models from "../../models/index.cjs";
import type { Page } from "../../models/instances.js";
import log from "../../utils/loggerTs.js";
import type { ApiHandler } from "../../httpTypes.js";
import { resultOf } from "../../utils/callback.js";
import { PageActions } from "../shared/PageActions.js";

const pages = new PageActions("group");
export class GroupPagesController {
  static readonly add = pages.write("newPage");
  static readonly forAdmin = pages.forAdmin;
  static readonly updateLocale = pages.write("updatePageLocale");
  static readonly updateWeight = pages.write("updatePageWeight");
  static readonly publish = pages.write("publishPage");
  static readonly unpublish = pages.write("unPublishPage");
  static readonly remove = pages.write("deletePage");

  static readonly list: ApiHandler = async (req, res) => {
    const key = "cache:groupPages:" + req.params.groupId;
    try {
      const cached = await req.redisClient.get(key);
      if (cached) return res.send(JSON.parse(cached));
      const group = await models.Group.findOne({
        where: { id: req.params.groupId },
        attributes: ["id"],
        include: [
          {
            model: models.Community,
            attributes: ["id"],
            include: [{ model: models.Domain, attributes: ["id"] }],
          },
        ],
      });
      if (!group?.Community?.Domain) return res.sendStatus(404);
      const where = {
        group_id: group.id,
        community_id: group.Community.id,
        domain_id: group.Community.Domain.id,
      };
      const result = await resultOf<Page[]>((done) =>
        models.Page.getPages(req, where, done),
      );
      if (result)
        await req.redisClient.setEx(
          key,
          parseInt(process.env.PAGES_CACHE_TTL || "3"),
          JSON.stringify(result),
        );
      res.send(result);
    } catch (error) {
      log.error("Could not load group pages", { error });
      res.sendStatus(500);
    }
  };
}
