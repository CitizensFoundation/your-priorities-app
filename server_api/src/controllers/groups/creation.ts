import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import type { Group } from "../../models/instances.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { completed } from "../../utils/callback.js";
import { hasAgentKey } from "../../authorization/access.js";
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

export async function finishGroupSave(req: YpRequest, group: Group) {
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

export async function createGroup(req: YpRequest, res: Response) {
  try {
    const { agentFabricUserId, agentFabricGroupId } = req.query;
    if (
      !req.user &&
      typeof agentFabricUserId === "string" &&
      hasAgentKey(req)
    ) {
      const user = await models.User.findByPk(agentFabricUserId);
      if (user) Object.assign(req, { user });
    }
    if (!req.user) return res.sendStatus(401);
    const group = models.Group.build({
      name: req.body.name,
      objectives: req.body.objectives || req.body.description,
      access: models.Group.convertAccessFromRadioButtons(req.body),
      user_id: req.user.id,
      community_id: Number(req.params.communityId),
      theme_id: req.body.themeId ? parseInt(req.body.themeId) : null,
    });
    if (req.body.in_group_folder_id)
      group.in_group_folder_id = parseInt(req.body.in_group_folder_id);
    if (req.body.is_group_folder === "true") group.is_group_folder = true;
    updateGroupConfigParameters(req, group);
    await group.save();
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
    sendGroupOrError(res, null, "create", req.user, error);
  }
}
