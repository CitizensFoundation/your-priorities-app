import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import queue from "../../services/workers/queue.cjs";
import { normalizeImageGenerationProfileOptions } from "../../services/llms/imageGeneration/imageModelConfig.js";
import {
  type CollectionType,
  validateImageGenerationStartRequest,
  canPollImageGenerationJob,
  publicJobFields,
} from "../../utils/ai_image_generation_guard.js";

export class CollectionImages {
  static generate(collectionType: CollectionType): ApiHandler {
    const parameter = collectionType + "Id";
    return async (req, res) => {
      const collectionId = Number(req.params[parameter]);
      const options = normalizeImageGenerationProfileOptions(
        req.body.imageGenerationProfile,
        req.body.generationContext,
        req.body.imageType,
      );
      if ("error" in options)
        return res.status(400).send({ error: options.error });
      try {
        const guard = await validateImageGenerationStartRequest(req, {
          collectionType,
          collectionId,
        });
        if (!guard.allowed) return res.status(guard.status).send(guard.body);
        const job = await models.AcBackgroundJob.createJobAsync(
          {},
          {
            ...guard.internalData,
            imageGenerationProfile: options.imageGenerationProfile,
          },
        );
        queue.add(
          "process-generative-ai",
          {
            type: "collection-image",
            userId: guard.userId,
            jobId: job.id,
            collectionId,
            collectionType,
            prompt: req.body.prompt,
            imageType: req.body.imageType,
            generationContext: guard.generationContext,
            imageGenerationProfile: options.imageGenerationProfile,
            imageProvider: options.imageProvider,
            imageModel: options.imageModel,
            imageSize: options.imageSize,
            imageQuality: options.imageQuality,
          },
          "critical",
        );
        res.send({ jobId: job.id });
      } catch (error) {
        log.error("Could not start image generation", {
          error,
          collectionType,
          collectionId,
          userId: req.user?.id,
        });
        res.sendStatus(500);
      }
    };
  }

  static readonly progress: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const job = await models.AcBackgroundJob.findByPk(req.params.jobId, {
        attributes: ["id", "progress", "error", "data", "internal_data"],
      });
      if (!canPollImageGenerationJob(req, job)) return res.sendStatus(404);
      res.send(publicJobFields(job));
    } catch (error) {
      log.error("Could not get image generation job", {
        error,
        userId: req.user.id,
      });
      res.sendStatus(500);
    }
  };
}
