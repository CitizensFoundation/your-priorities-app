import _ from "lodash";
import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import {
  getSplitUrl,
  getSharingParameters,
} from "../../utils/sharing_parameters.js";
import { brandingFor } from "./branding.js";
import { insertHeaders } from "./headers.js";
import log from "../../utils/loggerTs.js";

async function metadata(req: YpRequest) {
  const { id, type } = getSplitUrl(req);
  if (id && /^\d+$/.test(id)) {
    const attributes = ["id", "name", "description", "language"] as const;
    if (type === "community") {
      const current = req.ypCommunity;
      const community =
        current &&
        current.id === Number(id) &&
        current.name &&
        current.description
          ? current
          : await models.Community.findByPk(id, { attributes });
      return community ? getSharingParameters(req, type, community) : null;
    }
    if (type === "group") {
      const group = await models.Group.findByPk(id, {
        attributes: ["id", "name", "objectives", "language"],
      });
      return group ? getSharingParameters(req, type, group) : null;
    }
    if (type === "post") {
      const post = await models.Post.findByPk(id, { attributes });
      return post ? getSharingParameters(req, type, post) : null;
    }
  }
  return req.ypDomain
    ? getSharingParameters(req, "domain", req.ypDomain)
    : null;
}

export async function renderIndex(template: string, req: YpRequest) {
  const branding = brandingFor(req.hostname);
  const data = await metadata(req).catch((error) => {
    log.warn("Could not load sharing data", { error });
    return null;
  });
  const values: Record<string, string> = {
    XappNameX: data?.title ?? branding.title,
    XdescriptionX: data?.description ?? branding.description,
    "Xogp:urlX": data?.url ?? "",
    "Xogp:imageX": "",
    "Xog:localeX": data?.locale ?? "",
    XmanifestPathX: branding.manifest,
  };
  const html = insertHeaders(
    template,
    req.ypDomain?.configuration,
    !!req.useNewVersion,
  );
  return html.replace(
    /XappNameX|XdescriptionX|Xogp:urlX|Xogp:imageX|Xog:localeX|XmanifestPathX/g,
    (key) => _.escape(values[key]),
  );
}
