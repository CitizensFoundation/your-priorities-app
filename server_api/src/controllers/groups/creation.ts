import type { Editable } from "../../models/queries.js";
import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import type { Group } from "../../models/instances.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { completed } from "../../utils/callback.js";
import {
  InvalidGroupFolder,
  lockFolderAssignment,
  refreshLockedFolder,
} from "../../utils/groupFolderCounters.js";
import { positiveDbId } from "../../utils/is_valid_db_id.js";
import { addAgentFabricUserToSessionIfNeeded } from "../shared/agentSession.js";
import queue from "../../services/workers/queue.cjs";
import { sendGroupOrError } from "./responses.js";
import { updateGroupConfigParameters } from "./settings.js";

async function copyGroupAppearance(group: Group, id: string) {
  try {
    const source = await models.Group.findByPk(id, {
      include: [{ model: models.Image, as: "GroupLogoImages" }],
    });
    if (source?.configuration?.theme) {
      group.configuration = {
        ...group.configuration,
        theme: { ...source.configuration.theme },
      };
      await group.save();
    }
    for (const image of source?.GroupLogoImages ?? [])
      await group.addGroupLogoImage(image);
  } catch (error) {
    log.error("Error copying theme and logo from agent fabric group", {
      groupId: group.id,
      id,
      error,
    });
  }
}

export async function finishGroupSave(
  req: YpRequest,
  group: Editable<Group, "id" | "setupImages" | "configuration" | "changed">,
) {
  await completed((done) => group.setupImages(req, group.id, done));
  const collection = {
    collectionId: group.id,
    collectionType: "group" as const,
  };
  queue.add(
    "process-moderation",
    { ...collection, type: "estimate-collection-toxicity" },
    "high",
  );
  queue.add(
    "process-moderation",
    { ...collection, type: "collection-review-and-annotate-images" },
    "medium",
  );
  if (Number(group.configuration?.groupType) === 3) {
    const { PolicySynthAgentsController } =
      await import("../../agents/controllers/policySynthAgents.js");
    await PolicySynthAgentsController.setupApiKeysForGroup(group);
  }
}

export async function saveGroup(
  group: Editable<
    Group,
    | "id"
    | "community_id"
    | "in_group_folder_id"
    | "is_group_folder"
    | "isNewRecord"
    | "changed"
  >,
) {
  const id = group.in_group_folder_id;
  if (group.isNewRecord ? id === null : !group.changed("in_group_folder_id")) {
    await group.save();
    return;
  }
  await models.sequelize.transaction(async (transaction) => {
    const { ancestors } = await lockFolderAssignment(
      { id, community_id: group.community_id },
      transaction,
      group,
    );
    await group.save({ transaction });
    for (const folder of ancestors)
      await refreshLockedFolder(folder, transaction);
  });
}

export async function createGroup(req: YpRequest, res: Response) {
  try {
    const { agentFabricGroupId } = req.query;
    await addAgentFabricUserToSessionIfNeeded(req);
    if (!req.user) return res.sendStatus(401);
    const group = models.Group.build({
      name: req.body.name,
      objectives: req.body.objectives || req.body.description,
      access: models.Group.convertAccessFromRadioButtons(req.body),
      user_id: req.user.id,
      community_id: Number(req.params.communityId),
      theme_id: req.body.themeId ? parseInt(req.body.themeId) : null,
    });
    if (req.body.in_group_folder_id) {
      const folder = positiveDbId(req.body.in_group_folder_id);
      if (!folder) return res.sendStatus(400);
      group.in_group_folder_id = folder;
    }
    if (req.body.is_group_folder === "true") group.is_group_folder = true;
    updateGroupConfigParameters(req, group);
    await saveGroup(group);
    queue.add(
      "process-similarities",
      { type: "update-collection", groupId: group.id },
      "low",
    );
    if (typeof agentFabricGroupId === "string" && agentFabricGroupId)
      await copyGroupAppearance(group, agentFabricGroupId);
    await completed((done) =>
      group.updateAllExternalCounters(req, "up", "counter_groups", done),
    );
    await completed((done) =>
      models.Group.addUserToGroupIfNeeded(group.id, req, done),
    );
    await group.addGroupAdmin(req.user.id);
    await finishGroupSave(req, group);
    res.send(group);
  } catch (error) {
    if (error instanceof InvalidGroupFolder) return res.sendStatus(400);
    sendGroupOrError(res, null, "create", req.user, error);
  }
}
