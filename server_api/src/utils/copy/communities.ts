import models from "../../models/index.cjs";
import type { Community } from "../../models/instances.js";
import type { DbId } from "../../models/methods.js";
import { cloneTranslationForCommunity } from "../../services/utils/translation_cloning.js";
import { refreshCommunity } from "../contentCounters.js";
import {
  type CommunityCopy,
  type CopyContext,
  type LinkFrom,
  fields,
  media,
} from "./context.js";
import { copyPages } from "./pages.js";
import { duplicateGroup } from "./groups.js";

async function copyAssets(
  ctx: CopyContext,
  source: Community,
  target: Community,
) {
  const { transaction, options } = ctx;
  if (source.CommunityLogoImages?.length)
    await target.addCommunityLogoImages(source.CommunityLogoImages, {
      transaction,
    });
  if (source.CommunityHeaderImages?.length)
    await target.addCommunityHeaderImages(source.CommunityHeaderImages, {
      transaction,
    });
  if (source.CommunityLogoVideos?.length)
    await target.addCommunityLogoVideos(source.CommunityLogoVideos, {
      transaction,
    });
  const query = { attributes: ["id"], joinTableAttributes: [], transaction };
  const admins = await source.getCommunityAdmins(query);
  if (admins.length) await target.addCommunityAdmins(admins, { transaction });
  if (!options.skipUsers) {
    const users = await source.getCommunityUsers(query);
    if (users.length) await target.addCommunityUsers(users, { transaction });
  }
}

async function copySettings(
  ctx: CopyContext,
  source: Community,
  from?: LinkFrom | null,
) {
  const configuration = { ...source.configuration, useAsTemplate: false };
  if (from) {
    configuration.customBackURL = `/community/${from.id}`;
    configuration.customBackName = from.name;
  }
  // Replacing a list deletes its backing record. Keep the access restriction
  // on a template, without sharing or importing the source members' IDs.
  const id = configuration.ssnLoginListDataId;
  if (id) {
    const { transaction } = ctx;
    let ssns: string[] = [];
    if (!ctx.options.skipUsers && source.domain_id === ctx.domainId) {
      const original = await models.GeneralDataStore.findByPk(id, {
        transaction,
      });
      if (!Array.isArray(original?.data?.ssns))
        throw new Error("Source login list not found");
      ssns = original.data.ssns;
    }
    const list = await models.GeneralDataStore.create(
      { data: { ssns } },
      { transaction },
    );
    configuration.ssnLoginListDataId = list.id;
  }
  return configuration;
}

export async function duplicateCommunity(
  ctx: CopyContext,
  id: DbId,
  from?: LinkFrom | null,
): Promise<CommunityCopy> {
  const { transaction, domainId, options, communities } = ctx;
  const existing = communities.get(Number(id));
  if (existing) return existing;
  const source = await models.Community.findByPk(id, {
    transaction,
    include: [
      "CommunityLogoImages",
      "CommunityHeaderImages",
      "CommunityLogoVideos",
    ].map(media),
  });
  if (!source) throw new Error("Source community not found");
  const values = fields(source.toJSON());
  if (values.data) {
    delete values.data.fraudDeletionsAuditLogs;
    delete values.data.lastFraudScanResults;
  }
  const row = await models.Community.create(
    {
      ...values,
      domain_id: domainId,
      hostname: source.hostname ? source.hostname + "-copy" : source.hostname,
      in_community_folder_id:
        source.domain_id === domainId ? source.in_community_folder_id : null,
      configuration: await copySettings(ctx, source, from),
      counter_points: 0,
      counter_posts: 0,
      counter_groups: 0,
      counter_organizations: 0,
      ...(options.skipUsers && { counter_users: 0 }),
    },
    { transaction },
  );
  // Register before traversing links. A back link points to the new root
  // and two references to one community share its copy.
  const target = Object.assign(row, {
    groupMapping: new Map<number, number>(),
  });
  communities.set(source.id, target);
  await copyPages(source, target, "community_id", transaction);
  await cloneTranslationForCommunity(source, target, transaction);
  await copyAssets(ctx, source, target);
  if (options.copyGroups || options.copyOneGroupId !== undefined) {
    const groups = await models.Group.findAll({
      attributes: ["id"],
      transaction,
      order: [["id", "asc"]],
      where: {
        community_id: source.id,
        ...(options.copyOneGroupId !== undefined
          ? { id: options.copyOneGroupId }
          : { in_group_folder_id: null }),
      },
    });
    if (!groups.length && options.copyOneGroupId !== undefined)
      throw new Error("Group outside source community");
    for (const group of groups)
      await duplicateGroup(
        ctx,
        group.id,
        target,
        (linked, parent) => duplicateCommunity(ctx, linked, parent),
        target.groupMapping,
      );
    await target.update(
      { counter_groups: target.groupMapping.size },
      { transaction },
    );
    await refreshCommunity(target.id, transaction);
    await target.reload({ transaction });
  }
  return target;
}
