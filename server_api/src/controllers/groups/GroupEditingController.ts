import { completed } from "../../utils/callback.js";
import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import { type ApiHandler } from "../../httpTypes.js";
import { sendGroupOrError } from "./responses.js";
import { moveGroupTo, updateGroupConfigParameters } from "./settings.js";
import { finishGroupSave, saveGroup } from "./creation.js";
import { InvalidGroupFolder } from "../../utils/groupFolderCounters.js";

export class GroupEditingController {
  static readonly update: ApiHandler = async (req, res) => {
    try {
      const group = await models.Group.findOne({
        where: { id: req.params.id },
        order: [
          [{ model: models.Image, as: "GroupLogoImages" }, "created_at", "asc"],
          [
            { model: models.Image, as: "GroupHeaderImages" },
            "created_at",
            "asc",
          ],
          [
            { model: models.Video, as: "GroupLogoVideos" },
            "updated_at",
            "desc",
          ],
          [
            { model: models.Video, as: "GroupLogoVideos" },
            { model: models.Image, as: "VideoImages" },
            "updated_at",
            "asc",
          ],
        ],
        include: [
          {
            model: models.Community,
            required: true,
            attributes: ["id", "access"],
          },
          {
            model: models.Image,
            as: "GroupLogoImages",
            attributes: models.Image.defaultAttributesPublic,
            required: false,
          },
          {
            model: models.Video,
            as: "GroupLogoVideos",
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
            as: "GroupHeaderImages",
            attributes: models.Image.defaultAttributesPublic,
            required: false,
          },
        ],
      });
      if (!group) return res.sendStatus(404);
      group.name = req.body.name;
      group.objectives = req.body.objectives || req.body.description;
      group.theme_id = req.body.themeId ? parseInt(req.body.themeId) : null;
      group.access = models.Group.convertAccessFromRadioButtons(req.body);
      updateGroupConfigParameters(req, group);
      if (req.body.moveGroupTo && !moveGroupTo(req, group))
        return res.sendStatus(400);
      await saveGroup(group);
      queue.add(
        "process-similarities",
        { type: "update-collection", groupId: group.id },
        "low",
      );
      await finishGroupSave(req, group);
      res.send(group);
    } catch (error) {
      if (error instanceof InvalidGroupFolder) return res.sendStatus(400);
      sendGroupOrError(res, null, "update", req.user, error);
    }
  };
  private static cleanUp(
    action: "remove" | "content" | "anonymize",
  ): ApiHandler {
    return async (req, res) => {
      if (!req.user) return res.sendStatus(401);
      try {
        const group = await models.Group.findByPk(req.params.id);
        if (!group) return res.sendStatus(404);
        const target = {
          groupName: group.name,
          groupId: group.id,
          userId: req.user.id,
        };
        if (action === "anonymize") {
          const delay = 7 * 24 * 60 * 60 * 1000;
          queue.add(
            "process-anonymization",
            { type: "notify-group-users", ...target, delayMs: delay },
            "high",
          );
          queue.add(
            "process-anonymization",
            {
              type: "anonymize-group-content",
              ...target,
              useNotification: true,
              resetCounters: true,
            },
            "high",
            { delay },
          );
        } else {
          if (action === "remove") {
            await group.update({ deleted: true });
            queue.add(
              "process-similarities",
              { type: "update-collection", groupId: group.id },
              "low",
            );
          }
          queue.add(
            "process-deletion",
            {
              type: "delete-group-content",
              ...target,
              resetCounters: true,
              ...(action === "content" && { useNotification: true }),
            },
            "critical",
          );
          if (action === "remove")
            await completed((done) =>
              group.updateAllExternalCounters(
                req,
                "down",
                "counter_groups",
                done,
              ),
            );
        }
        res.sendStatus(200);
      } catch (error) {
        sendGroupOrError(res, null, action, req.user, error);
      }
    };
  }
  static readonly remove = GroupEditingController.cleanUp("remove");
  static readonly deleteContent = GroupEditingController.cleanUp("content");
  static readonly anonymizeContent =
    GroupEditingController.cleanUp("anonymize");
}
