import { Op } from "sequelize";
import type { Include } from "../../models/joins.js";
import type { Community } from "../../models/instances.js";
import _ from "lodash";
import models from "../../models/index.cjs";
import { domainAdmin } from "../../authorization/access.js";
import type { DbId } from "../../models/methods.js";
import type { YpRequest } from "../../httpTypes.js";
import {
  byCommunitySize,
  communityImages,
  childCommunities,
  communityMember,
  type CommunityRole,
  publicCommunities,
} from "../shared/communityQueries.js";

export function loginFeatures(req: YpRequest) {
  const keys = req.ypDomain?.secret_api_keys;
  return {
    ...((keys?.saml?.entryPoint?.length ?? 0) > 6 && {
      samlLoginProvided: true,
    }),
    ...((keys?.facebook?.client_secret?.length ?? 0) > 6 && {
      facebookLoginProvided: true,
    }),
    ...(process.env.GOOGLE_MAPS_API_KEY && {
      googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY,
    }),
    ...(process.env.ZIGGEO_ENABLED && {
      ziggeoEnabled: process.env.ZIGGEO_ENABLED,
    }),
    ...(process.env.OPENAI_API_KEY && { hasLlm: true }),
    ...(process.env.LOGIN_CALLBACK_CUSTOM_HOSTNAME && {
      loginCallbackCustomHostName: process.env.LOGIN_CALLBACK_CUSTOM_HOSTNAME,
    }),
  };
}

function listCommunities(
  domainId: number,
  member?: { role: CommunityRole; id: number },
) {
  const include: Include<Community>[] = [
    ...communityImages(),
    childCommunities(),
  ];
  if (member?.role !== "CommunityUsers")
    include.push({
      model: models.Domain,
      as: "Domain",
      attributes: ["id", "configuration", "name"],
      required: false,
    });
  if (member) include.push(communityMember(member.role, member.id));
  return models.Community.findAll({
    where: {
      domain_id: domainId,
      in_community_folder_id: null,
      [Op.and]: [
        {
          [Op.or]: [
            { "configuration.customBackURL": { [Op.is]: null } },
            { "configuration.alwaysShowOnDomainPage": true },
          ],
        },
      ],
      ...(!member && {
        ...publicCommunities(),
        [Op.or]: [
          {
            counter_users: {
              [Op.gt]: parseInt(
                process.env.MINIMUM_USERS_FOR_COMMUNITY_TO_SHOW || "21",
              ),
            },
          },
          { status: "featured" },
          { is_community_folder: { [Op.ne]: false } },
        ],
      }),
    },
    limit: 500,
    attributes: models.Community.defaultAttributesPublic,
    order: byCommunitySize(),
    include,
  });
}

export async function getDomain(req: YpRequest, id: DbId) {
  const isAdmin = await domainAdmin({ id }, req);
  const domain = await models.Domain.findByPk(id, {
    attributes: isAdmin ? undefined : models.Domain.defaultAttributesPublic,
    order: [
      [{ model: models.Image, as: "DomainLogoImages" }, "created_at", "asc"],
      [{ model: models.Image, as: "DomainHeaderImages" }, "created_at", "asc"],
      [{ model: models.Video, as: "DomainLogoVideos" }, "updated_at", "desc"],
      [
        { model: models.Video, as: "DomainLogoVideos" },
        { model: models.Image, as: "VideoImages" },
        "updated_at",
        "asc",
      ],
    ],
    include: [
      {
        model: models.Image,
        as: "DomainLogoImages",
        attributes: models.Image.defaultAttributesPublic,
        required: false,
      },
      {
        model: models.Video,
        as: "DomainLogoVideos",
        attributes: ["id", "formats", "viewable", "public_meta"],
        required: false,
        include: [
          {
            model: models.Image,
            as: "VideoImages",
            attributes: ["formats", "updated_at"],
            required: false,
          },
        ],
      },
      {
        model: models.Image,
        as: "DomainHeaderImages",
        attributes: models.Image.defaultAttributesPublic,
        required: false,
      },
    ],
  });
  if (!domain) return null;
  let communities = await listCommunities(domain.id);
  if (req.user) {
    const [admin, member] = await Promise.all([
      listCommunities(domain.id, { role: "CommunityAdmins", id: req.user.id }),
      listCommunities(domain.id, { role: "CommunityUsers", id: req.user.id }),
    ]);
    communities = _.uniqBy([...communities, ...admin, ...member], "id");
  }
  Object.assign(domain.dataValues, loginFeatures(req), {
    Communities: communities,
  });
  return domain;
}
