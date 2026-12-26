import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { completed } from "../../utils/callback.js";
import { action } from "../shared/action.js";

const logo = { model: models.Image, as: "OrgLogoImgs", required: false };
const header = {
  model: models.Image,
  as: "OrganizationHeaderImages",
  required: false,
};
const domain = {
  model: models.Domain,
  attributes: models.Domain.defaultAttributesPublic,
};

function details(req: YpRequest) {
  const { name, description, website } = req.body;
  return {
    name,
    description,
    website,
    access: models.Organization.convertAccessFromRadioButtons(req.body),
  };
}

export class OrganizationController {
  static readonly list = action("Organization", "list", async (req, res) => {
    res.send(
      await models.Organization.findAll({
        where: { domain_id: req.params.domainId },
        order: [[logo, "created_at", "asc"]],
        include: [domain, logo],
      }),
    );
  });

  static readonly get = action("Organization", "view", async (req, res) => {
    const organization = await models.Organization.findByPk(req.params.id, {
      order: [
        [logo, "created_at", "asc"],
        [header, "created_at", "asc"],
      ],
      include: [domain, logo, header],
    });
    if (!organization) return res.sendStatus(404);
    res.send(organization);
  });

  static readonly create = action(
    "Organization",
    "create",
    async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      const organization = await models.Organization.create({
        ...details(req),
        domain_id: Number(req.params.domainId),
        user_id: req.user.id,
        user_agent: req.useragent?.source,
        ip_address: req.clientIp,
      });
      await organization.addOrganizationAdmin(req.user.id);
      await completed((done) =>
        organization.updateAllExternalCounters(
          req,
          "up",
          "counter_organizations",
          done,
        ),
      );
      await completed((done) => organization.setupImages(req.body, done));
      res.send(organization);
    },
  );

  static readonly update = action(
    "Organization",
    "update",
    async (req, res) => {
      const organization = await models.Organization.findByPk(req.params.id);
      if (!organization) return res.sendStatus(404);
      await organization.update(details(req));
      await completed((done) => organization.setupImages(req.body, done));
      res.send(organization);
    },
  );

  static readonly remove = action(
    "Organization",
    "delete",
    async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      const organization = await models.Organization.findOne({
        where: { id: req.params.id, user_id: req.user.id },
      });
      if (!organization) return res.sendStatus(404);
      await organization.update({ deleted: true });
      await completed((done) =>
        organization.updateAllExternalCounters(
          req,
          "down",
          "counter_organizations",
          done,
        ),
      );
      res.sendStatus(200);
    },
  );
}
