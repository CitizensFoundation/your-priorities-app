import type { Response } from "express";
import type { Attributes } from "../../models/attributes.js";
import { Op, type WhereOptions } from "sequelize";
import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import {
  firstImage,
  images,
  limit,
  pageDetails,
  pagination,
  translatedDetails,
} from "./page.js";

export const publicGroups: WhereOptions<Attributes["Group"]> = {
  access: {
    [Op.in]: [
      models.Group.ACCESS_PUBLIC,
      models.Group.ACCESS_OPEN_TO_COMMUNITY,
    ],
  },
};

export class DirectoryController {
  static async domain(
    id: number,
    offset: number,
    req: YpRequest,
    res: Response,
  ) {
    const logo = images("DomainLogoImages");
    const domain = await models.Domain.findByPk(id, {
      attributes: ["id", "name", "description", "language", "configuration"],
      order: [[logo, "created_at", "desc"]],
      include: [logo],
    });
    if (!domain) return res.sendStatus(404);
    const path = "/domain/" + id;
    const details = {
      ...(await pageDetails(
        req,
        "domain",
        domain,
        firstImage(domain.DomainLogoImages),
      )),
      subItemsUrlbase: "/community/",
      subItemContainerName: "Communities",
      backUrl: path,
      backText: "Back to domain",
    };
    const staticHtml =
      domain.configuration?.welcomeHtmlInsteadOfCommunitiesList;
    if (typeof staticHtml === "string" && staticHtml.trim())
      return res.render("bot", {
        ...details,
        subItemIds: [],
        staticHtml,
        moreUrl: null,
        moreText: null,
      });
    const result = await models.Community.findAndCountAll({
      attributes: ["id", "name"],
      order: [
        ["created_at", "desc"],
        ["id", "desc"],
      ],
      where: { access: models.Community.ACCESS_PUBLIC, domain_id: id },
      limit,
      offset,
    });
    res.render("bot", {
      ...details,
      ...pagination(path, "communities", offset, result),
      subItemIds: result.rows,
    });
  }

  static async community(id: number, req: YpRequest, res: Response) {
    const logo = images("CommunityLogoImages");
    const community = await models.Community.findOne({
      where: { id, access: models.Community.ACCESS_PUBLIC },
      attributes: ["id", "name", "description", "domain_id", "language"],
      order: [[logo, "created_at", "desc"]],
      include: [
        logo,
        {
          model: models.Group,
          attributes: ["id", "name"],
          required: false,
          where: {
            ...publicGroups,
            configuration: { actAsLinkToCommunityId: { [Op.is]: null } },
          },
        },
      ],
    });
    if (!community) return res.sendStatus(404);
    res.render("bot", {
      ...(await translatedDetails(
        req,
        "community",
        community,
        firstImage(community.CommunityLogoImages),
      )),
      subItemsUrlbase: "/group/",
      subItemContainerName: "Groups",
      backUrl: "/domain/" + community.domain_id,
      backText: "Back to domain",
      subItemIds: community.Groups?.slice(0, 10000) ?? [],
    });
  }
}
