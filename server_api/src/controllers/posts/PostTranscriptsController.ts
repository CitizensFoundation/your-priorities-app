import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { sendPostOrError } from "./responses.js";

const timeoutMs = 15 * 60 * 1000;
export class PostTranscriptsController {
  static readonly edit: ApiHandler = async (req, res) => {
    try {
      const post = await models.Post.findByPk(req.params.id);
      if (!post) return res.sendStatus(404);
      const transcript = {
        ...post.public_data?.transcript,
        text: req.body.content,
        userEdited: true,
      };
      await post.update({ public_data: { ...post.public_data, transcript } });
      res.sendStatus(200);
    } catch (error) {
      sendPostOrError(res, null, "editTranscript", req.user, error);
    }
  };

  private static status(type: "audio" | "video"): ApiHandler {
    return async (req, res) => {
      try {
        const post = await models.Post.findByPk(req.params.id);
        const transcript = post?.public_data?.transcript;
        if (!post || !transcript) return res.sendStatus(404);
        const id = type === "video" ? transcript.videoId : transcript.audioId;
        const inProgress = transcript.inProgress === true && !!id;
        // Audio checks elapsed time first. Video only times out an active job.
        if (type === "video" && !inProgress)
          return res.send({ noInProgress: true });
        const finish = (result: { text: string } | { error: string }) =>
          post.update({
            public_data: {
              ...post.public_data,
              transcript: { ...transcript, ...result, inProgress: false },
            },
          });
        if (
          !transcript.inProgressDate ||
          new Date(transcript.inProgressDate).getTime() < Date.now() - timeoutMs
        ) {
          await finish({ error: "Timeout" });
          return res.send({ error: "Timeout" });
        }
        if (!inProgress) return res.send({ noInProgress: true });
        const media =
          type === "video"
            ? await models.Video.findByPk(id)
            : await models.Audio.findByPk(id);
        if (!media) return res.sendStatus(500);
        const result = media.meta?.transcript;
        if (result?.text) {
          await finish({ text: result.text });
          queue.add(
            "process-moderation",
            { type: "estimate-post-toxicity", postId: post.id },
            "high",
          );
          res.send({ text: result.text });
        } else if (result?.error) {
          await finish({ error: result.error });
          res.send({ error: result.error });
        } else res.send({ inProgress: true });
      } catch (error) {
        sendPostOrError(res, null, type + "TranscriptStatus", req.user, error);
      }
    };
  }
  static readonly audio = PostTranscriptsController.status("audio");
  static readonly video = PostTranscriptsController.status("video");
}
