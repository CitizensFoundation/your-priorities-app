import type { Request, Response } from "express";
import { Op } from "sequelize";
import { SitemapStream, streamToPromise } from "sitemap";
import { Readable } from "node:stream";
import models from "../models/index.cjs";
import type { Community, Domain } from "../models/instances.js";
import log from "./loggerTs.js";

const wildcardDomains = new Set([
  "betrireykjavik.is",
  "betraisland.is",
  "yrpri.org",
  "evoly.ai",
  "tarsalgo.net",
  "ypus.org",
  "idea-synergy.com",
  "localhost:4242",
]);

function communityUrl(hostname: string, domain: string, path = "") {
  return `https://${hostname}.${domain}${path}`;
}
export function siteUrl(domain: string, community?: string) {
  if (domain === "parliament.scot") return "https://engage.parliament.scot";
  if (domain === "engage-southampton.ac.uk")
    return "https://scca-online.engage-southampton.ac.uk";
  return community ? communityUrl(community, domain) : "https://" + domain;
}

async function siteLinks(domain: Domain, community?: Community) {
  const name = domain.domain_name;
  const wildcard = wildcardDomains.has(name);
  const path = "/domain/" + domain.id;
  const links = [community && wildcard ? "https://" + name + path : path];
  const visible = {
    access: models.Community.ACCESS_PUBLIC,
    status: { [Op.ne]: "hidden" },
    domain_id: domain.id,
  };
  if (!community || !wildcard) {
    const communities = await models.Community.findAll({
      attributes: ["id", "hostname"],
      where: visible,
    });
    for (const item of communities)
      links.push(
        wildcard && item.hostname
          ? communityUrl(item.hostname, name)
          : "/community/" + item.id,
      );
  }
  const groupWhere = {
    access: {
      [Op.in]: [
        models.Group.ACCESS_PUBLIC,
        models.Group.ACCESS_OPEN_TO_COMMUNITY,
      ],
    },
    status: { [Op.ne]: "hidden" },
    configuration: { actAsLinkToCommunityId: null },
  };
  const parent = {
    model: models.Community,
    attributes: ["id", "hostname"] as const,
    required: true,
    where: { ...visible, ...(community && { id: community.id }) },
  };
  const groups = await models.Group.findAll({
    attributes: ["id"],
    where: groupWhere,
    include: [parent],
  });
  for (const group of groups) {
    const path = "/group/" + group.id;
    links.push(
      wildcard && group.Community?.hostname
        ? communityUrl(group.Community.hostname, name, path)
        : path,
    );
  }
  if (community || !wildcard) {
    const posts = await models.Post.findAll({
      attributes: ["id"],
      include: [
        {
          model: models.Group,
          attributes: [],
          required: true,
          where: groupWhere,
          include: [{ ...parent, attributes: [] }],
        },
      ],
    });
    for (const post of posts) links.push("/post/" + post.id);
  }
  return links.map((url) => ({ url: url.replace(/\s/g, "") }));
}

export default async function generateSitemap(req: Request, res: Response) {
  try {
    const domain = req.ypDomain;
    const community = req.ypCommunity?.id ? req.ypCommunity : undefined;
    const hostname = siteUrl(domain.domain_name, community?.hostname);
    const key = `cache:sitemap:v4:${hostname}-${domain.id}-${community?.id ?? "all"}`;
    let xml = await req.redisClient.get(key);
    if (!xml) {
      const links = await siteLinks(domain, community);
      const output = Readable.from(links).pipe(new SitemapStream({ hostname }));
      xml = (await streamToPromise(output)).toString();
      const ttl = Number.parseInt(process.env.SITEMAP_CACHE_TTL ?? "3600");
      await req.redisClient.setEx(key, ttl > 0 ? ttl : 3600, xml);
    }
    res.type("application/xml").send(xml);
  } catch (error) {
    log.error("Could not generate sitemap", { error });
    res.status(500).end();
  }
}
