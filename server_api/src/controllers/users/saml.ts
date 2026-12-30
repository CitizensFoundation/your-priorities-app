import models from "../../models/index.cjs";
import type { Group, Community } from "../../models/instances.js";
import type { YpRequest } from "../../httpTypes.js";

async function referredCollections(referrer?: string) {
  type ProviderCommunity = Pick<
    Community,
    "configuration" | "hasCommunityAdmin"
  >;
  let community: ProviderCommunity | null | undefined;
  let group:
    | (Pick<Group, "configuration" | "hasGroupAdmin"> & {
        Community?: ProviderCommunity | null;
      })
    | null
    | undefined;
  if (!referrer || !URL.canParse(referrer, "http://localhost"))
    return { community, group };
  const path = new URL(referrer, "http://localhost").pathname;
  const match = path.match(/\/(community|group|post)\/(\d+)(?:\/|$)/);
  if (!match) return { community, group };
  const [, type, id] = match;
  const attributes = ["id", "configuration"] as const;
  const include = [{ model: models.Community, attributes }];
  if (type === "community")
    community = await models.Community.findByPk(id, { attributes });
  if (type === "group")
    group = await models.Group.findByPk(id, { attributes, include });
  if (type === "post") {
    const post = await models.Post.findByPk(id, {
      attributes: ["id"],
      include: [{ model: models.Group, attributes, include }],
    });
    group = post?.Group;
  }
  if (group) community = group.Community;
  return { community, group };
}

export async function samlSettings(req: YpRequest) {
  const { community, group } = await referredCollections(req.get("Referrer"));
  const [groupAdmin, communityAdmin] = await Promise.all([
    group && req.user ? group.hasGroupAdmin(req.user.id) : false,
    community && req.user ? community.hasCommunityAdmin(req.user.id) : false,
  ]);
  const config = communityAdmin ? null : community?.configuration;
  const forceSecureSamlLogin = !!(
    (!groupAdmin && group?.configuration?.forceSecureSamlLogin) ||
    config?.forceSecureSamlLogin ||
    req.ypDomain?.configuration?.forceElectronicIds
  );
  return {
    forceSecureSamlLogin: forceSecureSamlLogin || null,
    customSamlDeniedMessage: config?.customSamlDeniedMessage || null,
    customSamlLoginMessage: config?.customSamlLoginMessage || null,
  };
}
