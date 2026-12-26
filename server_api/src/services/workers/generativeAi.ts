import type { JobDone } from "./jobTypes.js";
import { AoiIconGenerator } from "../engine/allOurIdeas/iconGenerator.js";
import models from "../../models/index.cjs";
import { CollectionImageGenerator } from "../llms/imageGeneration/collectionImageGenerator.js";
import log from "../../utils/loggerTs.js";

export class GenerativeAiWorker {
  async process(workPackage: YpGenerativeAiWorkPackageData, done: JobDone) {
    const { type, jobId, imageType } = workPackage;
    if (type !== "collection-image") {
      done("Unknown type for workPackage: " + type);
      return;
    }
    try {
      const generator =
        imageType === "icon"
          ? new AoiIconGenerator()
          : new CollectionImageGenerator();
      const { imageId, imageUrl } =
        await generator.createCollectionImage(workPackage);
      if (!imageId) throw new Error("Missing generated image");
      await models.AcBackgroundJob.update(
        { data: { imageId, imageUrl }, progress: 100, error: null },
        { where: { id: jobId } },
      );
    } catch (error) {
      // Provider responses can include the prompt or a signed URL. The job
      // error is returned to the browser, so store only a public message.
      try {
        await models.AcBackgroundJob.updateErrorAsync(
          jobId,
          "Can't generate image try again later",
        );
      } catch (writeError) {
        log.error("Could not record image generation failure", {
          jobId,
          writeError,
        });
      }
      done(error);
      return;
    }
    done();
  }
}
