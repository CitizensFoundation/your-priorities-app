import {
  ids as associationIds,
  fields,
  media,
  type CopyContext,
  type LinkFrom,
} from "./context.js";
import models from "../../models/index.cjs";
import type { Community, Group } from "../../models/instances.js";
import type { DbId } from "../../models/methods.js";
import { cloneTranslationForGroup } from "../../services/utils/translation_cloning.js";
import { refreshGroup } from "../contentCounters.js";
import {
  checkFolderDepth,
  lockFolderAssignment,
  refreshLockedFolder,
} from "../groupFolderCounters.js";
import { copyPages } from "./pages.js";
import { duplicatePost } from "./posts.js";

async function copyGroupAssets(
  ctx: CopyContext,
  source: Pick<Group, "getGroupUsers" | "getGroupAdmins"> &
    Partial<
      Record<
        "GroupLogoImages" | "GroupHeaderImages" | "GroupLogoVideos",
        { id: number }[]
      >
    >,
  target: Group,
) {
  const { transaction, options } = ctx;
  if (source.GroupLogoImages?.length)
    await target.addGroupLogoImages(associationIds(source.GroupLogoImages), {
      transaction,
    });
  if (source.GroupHeaderImages?.length)
    await target.addGroupHeaderImages(
      associationIds(source.GroupHeaderImages),
      {
        transaction,
      },
    );
  if (source.GroupLogoVideos?.length)
    await target.addGroupLogoVideos(associationIds(source.GroupLogoVideos), {
      transaction,
    });
  const query = {
    attributes: ["id"] as const,
    joinTableAttributes: [],
    transaction,
  };
  const admins = await source.getGroupAdmins(query);
  if (admins.length)
    await target.addGroupAdmins(associationIds(admins), { transaction });
  if (!options.skipUsers) {
    const users = await source.getGroupUsers(query);
    if (users.length)
      await target.addGroupUsers(associationIds(users), { transaction });
  }
}

async function copyCategories(
  ctx: CopyContext,
  source: Pick<Group, "id">,
  target: Group,
) {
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
      await copy.addCategoryIconImages(associationIds(row.CategoryIconImages), {
        transaction,
      });
    if (row.CategoryHeaderImages?.length)
      await copy.addCategoryHeaderImages(
        associationIds(row.CategoryHeaderImages),
        {
          transaction,
        },
      );
  }
  return mapping;
}

type CopyLink = (id: DbId, from: LinkFrom) => Promise<Community>;
export async function duplicateGroup(
  ctx: CopyContext,
  id: DbId,
  community: Pick<Community, "id" | "name">,
  copyLink: CopyLink,
  mapping = new Map<number, number>(),
  folderId?: number,
  parentDepth = 0,
): Promise<Group> {
  const { transaction, options, domainId } = ctx;
  const source = await models.Group.findByPk(id, {
    include: (
      ["GroupLogoImages", "GroupHeaderImages", "GroupLogoVideos"] as const
    ).map(media),
    transaction,
  });
  if (!source) throw new Error("Source group not found");
  if (mapping.has(source.id)) throw new Error("Circular group folder");
  const folder =
    folderId ??
    (community.id === source.community_id ? source.in_group_folder_id : null);
  // Nested destinations created by this copy cannot move before commit.
  // An existing folder, including an inherited one, needs a lock.
  let depth = parentDepth;
  if (folder && !mapping.size) {
    const assignment = await lockFolderAssignment(
      { id: folder, community_id: community.id },
      transaction,
    );
    depth = assignment.depth;
  }
  if (source.is_group_folder) checkFolderDepth(depth + 1);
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
        depth + 1,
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
    if (source.is_group_folder) await refreshLockedFolder(target, transaction);
    else await refreshGroup(target.id, transaction);
    await target.reload({ transaction });
  }
  return target;
}
