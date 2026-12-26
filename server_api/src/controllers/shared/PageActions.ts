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
  write(action: Action): ApiHandler {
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
}
