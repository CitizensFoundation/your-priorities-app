import models from "../../models/index.cjs";
import { getSplitUrl } from "../../utils/sharing_parameters.js";
import { completed } from "../../utils/callback.js";
import { isValidDbId } from "../../utils/is_valid_db_id.js";
import { action } from "../shared/action.js";
import { DirectoryController } from "./DirectoryController.js";
import { DiscussionController } from "./DiscussionController.js";

function offset(url: string, key: string) {
  const raw = url.split(key + "Offset=")[1];
  const value = raw ? parseInt(raw.trim(), 10) : 0;
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export class BotController {
  static readonly get = action("Public page", "get", async (req, res) => {
    const { id, type, url } = getSplitUrl(req);
    const communitiesOffset = offset(url, "communities");
    if (id !== undefined && !Number.isNaN(Number(id))) {
      if (!isValidDbId(id)) return res.sendStatus(404);
      switch (type) {
        case "domain":
          return DirectoryController.domain(
            Number(id),
            communitiesOffset,
            req,
            res,
          );
        case "community":
          return DirectoryController.community(Number(id), req, res);
        case "land_use":
        case "group":
          return DiscussionController.group(
            Number(id),
            offset(url, "posts"),
            req,
            res,
          );
        case "post":
          return DiscussionController.post(
            Number(id),
            offset(url, "points"),
            req,
            res,
          );
        default:
          return res.sendStatus(404);
      }
    }
    try {
      await completed((done) => models.Domain.setYpDomain(req, res, done));
      await completed((done) =>
        models.Community.setYpCommunity(req, res, done),
      );
    } catch {
      return res.sendStatus(200);
    }
    if (req.ypCommunity?.id)
      return DirectoryController.community(req.ypCommunity.id, req, res);
    if (req.ypDomain?.id)
      return DirectoryController.domain(
        req.ypDomain.id,
        communitiesOffset,
        req,
        res,
      );
    res.sendStatus(404);
  });
}
