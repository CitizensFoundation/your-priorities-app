import { clientFields, type YpRequest } from "../../httpTypes.js";
import type { Response } from "express";
import log from "../../utils/loggerTs.js";
import type { Video } from "../instances.js";
import type { ModelRegistry } from "../types.js";
import type { MediaTarget } from "./types.js";

export async function attachVideo(
  models: ModelRegistry,
  video: Video,
  target: MediaTarget,
) {
  const { domainId, communityId, groupId, postId, pointId } = target;
  const options = { attributes: ["id"] as const, rejectOnEmpty: true as const };
  if (groupId) {
    const group = await models.Group.findByPk(groupId, options);
    await group.addGroupLogoVideo(video);
  } else if (communityId) {
    const community = await models.Community.findByPk(communityId, options);
    await community.addCommunityLogoVideo(video);
  } else if (domainId) {
    const domain = await models.Domain.findByPk(domainId, options);
    await domain.addDomainLogoVideo(video);
  } else if (postId) {
    const post = await models.Post.findByPk(postId, options);
    await post.addPostVideo(video);
  } else if (pointId) {
    const point = await models.Point.findByPk(pointId, options);
    await point.addPointVideo(video);
  } else throw new Error("No collection for video");
}

export async function saveZiggeo(
  models: ModelRegistry,
  req: YpRequest,
  res: Response,
  pointId?: MediaTarget["pointId"],
) {
  if (!req.user) throw new Error("Missing video owner");
  const video = await models.Video.create({
    user_id: req.user.id,
    ...clientFields(req),
    formats: [req.body.videoId],
    viewable: true,
    public_meta: { aspect: req.body.aspect, isZiggeo: true },
  });
  // The create-point route has only a groupId. Use the newly inserted point.
  if (pointId) return attachVideo(models, video, { pointId });
  await models.Video.addZiggeoVideoToContainer(req, video);
  if (!req.params.pointId) res.sendStatus(200);
}

async function detachVideo(
  models: ModelRegistry,
  video: Pick<Video, "id" | "user_id">,
  req: YpRequest,
) {
  const { groupId, communityId, domainId, pointId, postId } = req.params;
  if (req.query.removeByUserIdOnly)
    return !!req.user && video.user_id === req.user.id;
  if (groupId) {
    const group = await models.Group.findByPk(groupId, { attributes: ["id"] });
    if (req.query.htmlVideo) {
      if (!group || !(await group.hasGroupHtmlVideo(video.id))) return false;
      await group.removeGroupHtmlVideo(video.id);
    } else {
      if (!group || !(await group.hasGroupLogoVideo(video.id))) return false;
      await group.removeGroupLogoVideo(video.id);
    }
  } else if (communityId) {
    const community = await models.Community.findByPk(communityId, {
      attributes: ["id"],
    });
    if (!community || !(await community.hasCommunityLogoVideo(video.id)))
      return false;
    await community.removeCommunityLogoVideo(video.id);
  } else if (domainId) {
    const domain = await models.Domain.findByPk(domainId, {
      attributes: ["id"],
    });
    if (!domain || !(await domain.hasDomainLogoVideo(video.id))) return false;
    await domain.removeDomainLogoVideo(video.id);
  } else if (postId) {
    const post = await models.Post.findByPk(postId, { attributes: ["id"] });
    if (!post || !(await post.hasPostVideo(video.id))) return false;
    await post.removePostVideo(video.id);
  } else if (pointId) {
    const point = await models.Point.findByPk(pointId, { attributes: ["id"] });
    if (!point || !(await point.hasPointVideo(video.id))) return false;
    await point.removePointVideo(video.id);
  } else return false;
  return true;
}

export async function removeVideo(
  models: ModelRegistry,
  req: YpRequest,
  res: Response,
) {
  try {
    const video = await models.Video.findByPk(req.params.videoId, {
      attributes: ["id", "user_id"],
    });
    if (!video || !(await detachVideo(models, video, req))) {
      res.sendStatus(404);
      return;
    }
    // The previous cleanup called a method missing on CollectionImageGenerator.
    // Retain soft deletion only. URLs may also refer to external or shared media.
    await video.update({ deleted: true });
    res.sendStatus(200);
  } catch (error) {
    log.error("Could not remove video from collection", { error });
    res.sendStatus(500);
  }
}
