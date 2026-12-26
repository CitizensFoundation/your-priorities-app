import type { BackendSequelize, ColumnTypes } from "./types.js";
import log from "../utils/loggerTs.js";
import {
  createEncoder,
  encodingStatus,
  startEncoding,
  type CreateEncoderQueue,
} from "./media/encoding.js";
import {
  createUpload,
  publicUrl,
  fileKey,
  signUpload,
  attachToPost,
  completeUpload,
} from "./media/uploads.js";
import { setTimeout as wait } from "node:timers/promises";
import queue from "../services/workers/queue.cjs";
import {
  attachVideo,
  removeVideo,
  saveZiggeo,
} from "./media/videoCollections.js";
export default function defineVideo(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
  createQueue?: CreateEncoderQueue,
) {
  const Video = sequelize.define(
    "Video",
    {
      name: DataTypes.STRING,
      description: DataTypes.TEXT,
      meta: DataTypes.JSONB,
      public_meta: DataTypes.JSONB,
      formats: DataTypes.JSONB,
      views: { type: DataTypes.BIGINT, defaultValue: 0 },
      long_views: { type: DataTypes.BIGINT, defaultValue: 0 },
      user_id: DataTypes.INTEGER,
      viewable: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      ip_address: { type: DataTypes.STRING, allowNull: false },
      user_agent: { type: DataTypes.TEXT, allowNull: false },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
    },
    {
      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "videos",

      defaultScope: {
        where: {
          deleted: false,
        },
        order: [["created_at", "asc"]],
      },

      indexes: [
        {
          fields: ["meta"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          name: "videos_idx_deleted",
          fields: ["deleted"],
        },
        {
          fields: ["public_meta"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["formats"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["user_id", "viewable", "deleted"],
        },
        {
          fields: ["id", "deleted"],
        },
        {
          fields: ["updated_at", "deleted"],
        },
        {
          fields: ["created_at", "deleted"],
        },
      ],
    },
  );

  Video.associate = (models) => {
    Video.belongsTo(models.User, { foreignKey: "user_id" });
    Video.belongsToMany(models.Post, {
      as: "PostVideos",
      through: "PostVideo",
    });
    Video.belongsToMany(models.Image, {
      as: "VideoImages",
      through: "VideoImage",
    });
    Video.belongsToMany(models.Point, {
      as: "PointVideos",
      through: "PointVideo",
    });
    Video.belongsToMany(models.User, {
      as: "UserProfileVideos",
      through: "UserProfileVideo",
    });
    Video.belongsToMany(models.Community, {
      as: "CommunityLogoVideos",
      through: "CommunityLogoVideo",
    });
    Video.belongsToMany(models.Group, {
      as: "GroupLogoVideos",
      through: "GroupLogoVideo",
    });
    Video.belongsToMany(models.Group, {
      as: "GroupHtmlVideos",
      through: "GroupHtmlVideo",
    });
    Video.belongsToMany(models.Domain, {
      as: "DomainLogoVideos",
      through: "DomainLogoVideo",
    });
  };

  Video.defaultAttributesPublic = ["id", "updated_at", "formats"];

  Video.getRandomFileKey = (id) => fileKey("Video", id);
  Video.getFullUrl = publicUrl;
  Video.createAndGetSignedUploadUrl = (req, res) =>
    createUpload(sequelize.models, "Video", req, res);
  Video.prototype.getPreSignedUploadUrl = function (options, done) {
    return signUpload(this, Video.getRandomFileKey(this.id), options, done);
  };
  Video.prototype.createFormats = function (media) {
    const url = Video.getFullUrl(media.meta);
    if (!url) throw new Error("Missing video URL");
    this.formats = [url];
  };
  Video.startYrpriEncoderTranscodingJob = createEncoder(
    "Video",
    sequelize.models,
    createQueue,
  );
  Video.startTranscodingJob = (media, done) =>
    Video.startYrpriEncoderTranscodingJob(media, done);
  Video.startTranscoding = (media, options, _req, res) =>
    startEncoding(media, options, res, (done) =>
      Video.startTranscodingJob(media, done),
    );
  Video.getYrpriEncoderTranscodingJobStatus = (media, req, res) =>
    encodingStatus(sequelize.models, req, res, media);
  Video.getTranscodingJobStatus = (media, req, res) =>
    Video.getYrpriEncoderTranscodingJobStatus(media, req, res);
  Video.addToPost = (media, options, done) =>
    attachToPost(sequelize.models, media, options, done);
  Video.addToCollection = (media, options, done) => {
    if (options.postId) return Video.addToPost(media, options, done);
    if (options.groupId) return Video.addToGroup(media, options.groupId, done);
    if (options.communityId)
      return Video.addToCommunity(media, options.communityId, done);
    if (options.domainId)
      return Video.addToDomain(media, options.domainId, done);
    done("No collection to add to");
  };

  const load = (id: string | number | undefined) => {
    if (id == null) throw new Error("Missing media id");
    return Video.findByPk(id, {
      attributes: [...Video.defaultAttributesPublic, "user_id", "meta"],
      rejectOnEmpty: true,
    });
  };

  Video.completeUploadAndAddToPoint = async (req, res, options, done) => {
    try {
      if (req.body.isZiggeo) {
        await Video.addZiggeoVideo(req, res);
        return done();
      }
      const media = await load(options.videoId);
      if (!(await completeUpload(media, req)))
        return done("Could not get video for wrong user");
      if (!options.pointId) throw new Error("Missing point id");
      const point = await sequelize.models.Point.findByPk(options.pointId, {
        rejectOnEmpty: true,
      });
      await point.addPointVideo(media);
    } catch (error) {
      return done(error);
    }
    done();
  };

  Video.completeUploadAndAddToCollection = async (req, res, options) => {
    try {
      if (req.body.isZiggeo) {
        await Video.addZiggeoVideo(req, res);
        return;
      }
      const media = await load(options.videoId);
      if (!(await completeUpload(media, req))) return res.sendStatus(401);
      await new Promise<void>((resolve, reject) =>
        Video.addToCollection(media, options, (error) =>
          error ? reject(error) : resolve(),
        ),
      );
      if (options.postId) {
        queue.add(
          "process-moderation",
          { type: "post-review-and-annotate-images", postId: options.postId },
          "medium",
          { delay: 20000 },
        );
      } else if (options.groupId || options.communityId) {
        queue.add(
          "process-moderation",
          {
            type: "collection-review-and-annotate-images",
            collectionId: options.groupId || options.communityId,
            collectionType: options.groupId ? "group" : "community",
          },
          "medium",
          { delay: 2000 },
        );
      }
      if (media.formats?.length)
        res.send({ videoId: options.videoId, videoUrl: media.formats[0] });
      else res.sendStatus(404);
    } catch (error) {
      log.error("Could not add video to collection", { error, options });
      res.sendStatus(500);
    }
  };

  Video.addToGroup = (video, groupId, done) =>
    attachVideo(sequelize.models, video, { groupId }).then(() => done(), done);
  Video.addToCommunity = (video, communityId, done) =>
    attachVideo(sequelize.models, video, { communityId }).then(
      () => done(),
      done,
    );
  Video.addToDomain = (video, domainId, done) =>
    attachVideo(sequelize.models, video, { domainId }).then(() => done(), done);
  Video.addZiggeoVideoToContainer = (req, video) =>
    attachVideo(sequelize.models, video, req.params);
  Video.addZiggeoVideo = (req, res) => saveZiggeo(sequelize.models, req, res);
  Video.removeVideoFromCollection = (req, res) =>
    removeVideo(sequelize.models, req, res);
  Video.getThumbnailUrl = (video, index) => {
    if (!video.meta) throw new Error("Missing video metadata");
    const key =
      video.meta.fileKey +
      "_thumbs-" +
      video.id +
      "-" +
      String(index).padStart(5, "0").slice(-5) +
      ".png";
    return publicUrl({
      fileKey: key,
      publicBucket: process.env.MINIO_ROOT_USER
        ? process.env.S3_VIDEO_THUMBNAIL_BUCKET
        : video.meta.thumbnailBucket,
      endPoint: process.env.MINIO_ROOT_USER
        ? process.env.S3_ENDPOINT
        : video.meta.endPoint,
    })!;
  };
  Video.setupThumbnailsAfterTranscoding = async (
    video,
    duration,
    req,
    done,
  ) => {
    try {
      if (!req.user) throw new Error("Missing thumbnail owner");
      const count = Math.max(1, Math.floor(duration / 10));
      for (let i = 1; i <= count; i++) {
        const image = await sequelize.models.Image.create({
          s3_bucket_name: video.meta?.thumbnailBucket,
          user_id: req.user.id,
          user_agent: "AWS Transcoder",
          ip_address: "127.0.0.1",
          formats: JSON.stringify([Video.getThumbnailUrl(video, i)]),
        });
        // Gallery order follows image timestamps.
        await wait(1);
        await video.addVideoImage(image);
      }
    } catch (error) {
      return done(error);
    }
    done();
  };

  return Video;
}
