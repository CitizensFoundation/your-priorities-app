import { Op } from "sequelize";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import toJson from "../../utils/to_json.js";
import _ from "lodash";
import { type ApiHandler, userSummary } from "../../httpTypes.js";
import { isValidDbId } from "../../utils/is_valid_db_id.js";
import { sendDomainOrError } from "./responses.js";
import { getAvailableCommunityFolders } from "./folders.js";
import { getDomain, loginFeatures } from "./details.js";

export class DomainDetailsController {
  static readonly folders: ApiHandler = async (req, res) => {
    try {
      res.send(await getAvailableCommunityFolders(req));
    } catch (error) {
      sendDomainOrError(
        res,
        null,
        "getAvailableCommunityFolders",
        req.user,
        error,
      );
    }
  };

  static readonly oldBoot: ApiHandler = async (req, res) => {
    try {
      const domain = await getDomain(req, req.ypDomain.id);
      if (!domain) return res.sendStatus(404);
      res.send({
        community: req.ypCommunity?.id ? req.ypCommunity : undefined,
        domain,
      });
    } catch (error) {
      sendDomainOrError(res, null, "view", req.user, error);
    }
  };

  static readonly boot: ApiHandler = (req, res) => {
    const { secret_api_keys, user_agent, ip_address, ...visible } =
      req.ypDomain.dataValues;
    res.send({
      community: req.ypCommunity?.id ? req.ypCommunity : undefined,
      domain: {
        ...visible,
        ...loginFeatures(req),
        ...(process.env.CESIUM_ACCESS_TOKEN && {
          ionToken: process.env.CESIUM_ACCESS_TOKEN,
        }),
      },
    });
  };

  static readonly text: ApiHandler = function (req, res) {
    if (
      typeof req.query.textType === "string" &&
      req.query.textType.indexOf("domain") > -1
    ) {
      models.Domain.findOne({
        where: {
          id: req.params.id,
        },
        attributes: ["id", "name", "description", "configuration"],
      })
        .then(function (domain) {
          if (domain) {
            models.AcTranslationCache.getTranslation(
              req,
              domain,
              function (error, translation) {
                if (error) {
                  sendDomainOrError(
                    res,
                    req.params.id,
                    "translated",
                    req.user,
                    error,
                    500,
                  );
                } else {
                  res.send(translation);
                }
              },
            );
            log.info("Domain translatedTitle", { context: "translated" });
          } else {
            sendDomainOrError(
              res,
              req.params.id,
              "translated",
              req.user,
              "Not found",
              404,
            );
          }
        })
        .catch(function (error) {
          sendDomainOrError(res, null, "translated", req.user, error);
        });
    } else {
      sendDomainOrError(
        res,
        req.params.id,
        "translated",
        req.user,
        "Wrong textType",
        401,
      );
    }
  };

  static readonly get: ApiHandler = async (req, res) => {
    if (!isValidDbId(req.params.id)) return res.sendStatus(404);
    try {
      const domain = await getDomain(req, req.params.id);
      if (!domain) return res.sendStatus(404);
      res.send(domain);
    } catch (error) {
      sendDomainOrError(res, null, "view", req.user, error);
    }
  };

  static readonly mine: ApiHandler = function (req, res) {
    if (!req.user) return res.sendStatus(401);
    models.Domain.findAll({
      attributes: ["id", "name"],
      include: [
        {
          model: models.User,
          as: "DomainUsers",
          attributes: [],
          where: { id: req.user.id },
          required: false,
        },
        {
          model: models.User,
          as: "DomainAdmins",
          attributes: [],
          where: { id: req.user.id },
          required: false,
        },
      ],
      where: {
        [Op.or]: [
          { "$DomainUsers.id$": { [Op.eq]: req.user.id } },
          { "$DomainAdmins.id$": { [Op.eq]: req.user.id } },
        ],
      },
    })
      .then(function (domains) {
        // Deduplicate the domains in case the user is both an admin and a user
        const uniqueDomains = _.uniqBy(domains, "id");
        const domainList = uniqueDomains.map((domain) => ({
          id: domain.id,
          name: domain.name,
        }));
        log.info("Retrieved user domains", { userId: req.user?.id });
        res.send(domainList);
      })
      .catch(function (error) {
        log.error("Could not retrieve user domains", {
          err: error,
          context: "my_domains",
          user: toJson(userSummary(req.user)),
        });
        res.sendStatus(500);
      });
  };
}
