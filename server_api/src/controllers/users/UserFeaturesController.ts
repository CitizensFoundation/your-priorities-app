import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import plausiblemanagerModule from "../../services/engine/analytics/plausible/manager.cjs";
const { sendPlausibleFavicon } = plausiblemanagerModule;

export class UserFeaturesController {
  static readonly availableGroups: ApiHandler = function (req, res) {
    models.Group.findAll({
      attributes: ["id", "name", "access", "configuration"],
      include: [
        {
          model: models.Community,
          required: true,
          attributes: ["id", "domain_id"],
          where: {
            domain_id: req.ypDomain.id,
          },
        },
      ],
      where: {
        access: models.Group.ACCESS_PUBLIC,
      },
    })
      .then(function (groups) {
        res.send({ groups: groups, domainId: req.ypDomain.id });
      })
      .catch(function (error) {
        log.error("Error from get available groups", { err: error });
        res.sendStatus(500);
      });
  };

  static readonly hasTranslation: ApiHandler = (_req, res) => {
    res.send({
      hasAutoTranslation: !!process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON,
    });
  };

  static readonly hasPlausible: ApiHandler = function (_req, res) {
    if (process.env.PLAUSIBLE_SITE_NAME) {
      res.send({ plausibleSiteName: process.env.PLAUSIBLE_SITE_NAME });
    } else {
      res.sendStatus(404);
    }
  };

  static readonly favicon: ApiHandler = async (req, res) => {
    try {
      const iconFile = await sendPlausibleFavicon(req.params.sourceName);
      if (iconFile) {
        res.send(iconFile);
      } else {
        res.sendStatus(404);
      }
    } catch (error) {
      if (error == 404) {
        res.sendStatus(404);
      } else {
        log.error(`PlausibleFavIcon Error ${error}`);
        res.sendStatus(500);
      }
    }
  };
}
