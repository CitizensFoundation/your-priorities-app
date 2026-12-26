import models from "../../models/index.cjs";
import type { Community, Group } from "../../models/instances.js";
import type { DbId } from "../../models/methods.js";
import { cloneTranslationForGroup } from "../../services/utils/translation_cloning.js";
import { refreshGroup } from "../contentCounters.js";
import { fields, media, type CopyContext, type LinkFrom } from "./context.js";
import { copyPages } from "./pages.js";
import { duplicatePost } from "./posts.js";

async function copyGroupAssets(ctx: CopyContext, source: Group, target: Group) {
  const { transaction, options } = ctx;
  if (source.GroupLogoImages?.length)
    await target.addGroupLogoImages(source.GroupLogoImages, { transaction });
  if (source.GroupHeaderImages?.length)
    await target.addGroupHeaderImages(source.GroupHeaderImages, {
      transaction,
    });
  if (source.GroupLogoVideos?.length)
    await target.addGroupLogoVideos(source.GroupLogoVideos, { transaction });
  const query = { attributes: ["id"], joinTableAttributes: [], transaction };
  const admins = await source.getGroupAdmins(query);
  if (admins.length) await target.addGroupAdmins(admins, { transaction });
  if (!options.skipUsers) {
    const users = await source.getGroupUsers(query);
    if (users.length) await target.addGroupUsers(users, { transaction });
  }
}

async function copyCategories(ctx: CopyContext, source: Group, target: Group) {
  const { transaction } = ctx;
  const mapping = new Map<number, number>();
  const categories = await models.Category.findAll({
    where: { group_id: source.id },
    include: [media("CategoryIconImages"), media("CategoryHeaderImages")],
    transaction,
    order: [["id", "asc"]],
  });
  for (const row of categories) {
    const copy = await models.Category.create(
      { ...fields(row.toJSON()), group_id: target.id },
      { transaction },
    );
    mapping.set(row.id, copy.id);
    if (row.CategoryIconImages?.length)
      await copy.addCategoryIconImages(row.CategoryIconImages, { transaction });
    if (row.CategoryHeaderImages?.length)
      await copy.addCategoryHeaderImages(row.CategoryHeaderImages, {
        transaction,
      });
  }
  return mapping;
}

type CopyLink = (id: DbId, from: LinkFrom) => Promise<Community>;
export async function duplicateGroup(
  ctx: CopyContext,
  id: DbId,
  community: Community,
  copyLink: CopyLink,
  mapping = new Map<number, number>(),
  folderId?: number,
): Promise<Group> {
  const { transaction, options, domainId } = ctx;
  const source = await models.Group.findByPk(id, {
    include: ["GroupLogoImages", "GroupHeaderImages", "GroupLogoVideos"].map(
      media,
    ),
    transaction,
  });
  if (!source) throw new Error("Source group not found");
  if (mapping.has(source.id)) throw new Error("Circular group folder");
  const folder =
    folderId ??
    (community.id === source.community_id ? source.in_group_folder_id : null);
  const target = await models.Group.create(
    {
      ...fields(source.toJSON()),
      community_id: community.id,
      in_group_folder_id: folder,
      counter_points: 0,
      counter_posts: 0,
      ...(options.skipUsers && { counter_users: 0 }),
    },
    { transaction },
  );
  mapping.set(source.id, target.id);
  await copyPages(source, target, "group_id", transaction);
  await cloneTranslationForGroup(source, target, transaction);
  await copyGroupAssets(ctx, source, target);
  const categories = await copyCategories(ctx, source, target);

  if (options.deepCopyLinks && source.configuration?.actAsLinkToCommunityId) {
    const linked = await copyLink(
      source.configuration.actAsLinkToCommunityId,
      community,
    );
    await target.update(
      {
        configuration: {
          ...target.configuration,
          actAsLinkToCommunityId: linked.id,
        },
      },
      { transaction },
    );
  }
  if (source.is_group_folder) {
    const children = await models.Group.findAll({
      attributes: ["id"],
      where: {
        community_id: source.community_id,
        in_group_folder_id: source.id,
      },
      order: [["id", "asc"]],
      transaction,
    });
    // When cloning within the same community a destination nested in
    // the source would otherwise be traversed again as a new child.
    const created = new Set(mapping.values());
    for (const child of children) {
      if (created.has(child.id)) throw new Error("Folder inside source tree");
      await duplicateGroup(
        ctx,
        child.id,
        community,
        copyLink,
        mapping,
        target.id,
      );
    }
  }
  if (options.copyPosts) {
    const posts = await models.Post.findAll({
      attributes: ["id"],
      where: { group_id: source.id },
      order: [["id", "asc"]],
      transaction,
    });
    const destination = {
      group_id: target.id,
      community_id: community.id,
      domain_id: domainId,
    };
    for (const post of posts)
      await duplicatePost(ctx, post.id, destination, categories);
  }
  // Community copies run the same recount once, after all their groups exist.
  if (
    !ctx.communities.has(source.community_id ?? 0) &&
    (options.copyPosts || options.recountGroupPosts)
  ) {
    await refreshGroup(target.id, transaction);
    await target.reload({ transaction });
  }
  return target;
}
