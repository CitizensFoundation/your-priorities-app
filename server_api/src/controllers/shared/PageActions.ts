import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { completed, resultOf } from "../../utils/callback.js";
import log from "../../utils/loggerTs.js";
import type { Page } from "../../models/instances.js";

type Scope = "group" | "community" | "domain";
type Action =
  | "newPage"
  | "updatePageLocale"
  | "updatePageWeight"
  | "publishPage"
  | "unPublishPage"
  | "deletePage";
export class PageActions {
  constructor(private readonly scope: Scope) {}
  readonly add = this.write("newPage");
  readonly updateLocale = this.write("updatePageLocale");
  readonly updateWeight = this.write("updatePageWeight");
  readonly publish = this.write("publishPage");
  readonly unpublish = this.write("unPublishPage");
  readonly remove = this.write("deletePage");

  private write(action: Action): ApiHandler {
    return async (req, res) => {
      try {
        const where = {
          [this.scope + "_id"]: Number(req.params[this.scope + "Id"]),
          ...(action === "newPage"
            ? { title: {}, content: {} }
            : { id: Number(req.params.pageId) }),
        };
        await completed((done) => models.Page[action](req, where, done));
        res.sendStatus(200);
      } catch (error) {
        log.error("Page change failed", { scope: this.scope, action, error });
        res.sendStatus(500);
      }
    };
  }
  readonly forAdmin: ApiHandler = async (req, res) => {
    try {
      const where = {
        [this.scope + "_id"]: Number(req.params[this.scope + "Id"]),
      };
      const pages = await resultOf<Page[]>((done) =>
        models.Page.getPagesForAdmin(req, where, done),
      );
      res.send(pages);
    } catch (error) {
      log.error("Could not load admin pages", { scope: this.scope, error });
      res.sendStatus(500);
    }
  };

  readonly list: ApiHandler = async (req, res) => {
    if (this.scope === "group") return this.listGroup(req, res);
    try {
      const id = Number(req.params[this.scope + "Id"]);
      const community =
        this.scope === "community"
          ? await models.Community.findByPk(id, {
              attributes: ["id", "domain_id"],
            })
          : null;
      if (this.scope === "community" && !community) return res.sendStatus(404);
      const where = community
        ? { community_id: id, domain_id: community.domain_id ?? undefined }
        : { domain_id: id };
      const pages = await resultOf<Page[]>((done) =>
        models.Page.getPages(req, where, done),
      );
      res.send(pages);
    } catch (error) {
      log.error("Could not load pages", { scope: this.scope, error });
      res.sendStatus(500);
    }
  };

  private listGroup = async (req: YpRequest, res: Response) => {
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
