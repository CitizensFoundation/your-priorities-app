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
export default function defineAudio(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
  createQueue?: CreateEncoderQueue,
) {
  const Audio = sequelize.define(
    "Audio",
    {
      name: DataTypes.STRING,
      description: DataTypes.TEXT,
      meta: DataTypes.JSONB,
      public_meta: DataTypes.JSONB,
      formats: DataTypes.JSONB,
      listens: { type: DataTypes.BIGINT, defaultValue: 0 },
      long_listens: { type: DataTypes.BIGINT, defaultValue: 0 },
      user_id: DataTypes.INTEGER,
      listenable: {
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

      tableName: "audios",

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
          fields: ["user_id", "listenable", "deleted"],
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
        { name: "audios_idx_deleted", fields: ["deleted"] },
      ],
    },
  );

  Audio.associate = (models) => {
    Audio.belongsTo(models.User, { foreignKey: "user_id" });
    Audio.belongsToMany(models.Post, {
      as: "PostAudios",
      through: "PostAudio",
    });
    Audio.belongsToMany(models.Point, {
      as: "PointAudios",
      through: "PointAudio",
    });
  };

  Audio.defaultAttributesPublic = ["id", "updated_at", "formats"];

  Audio.getRandomFileKey = (id) => fileKey("Audio", id);
  Audio.getFullUrl = publicUrl;
  Audio.createAndGetSignedUploadUrl = (req, res) =>
    createUpload(sequelize.models, "Audio", req, res);
  Audio.prototype.getPreSignedUploadUrl = function (options, done) {
    return signUpload(this, Audio.getRandomFileKey(this.id), options, done);
  };
  Audio.prototype.createFormats = function (media) {
    const url = Audio.getFullUrl(media.meta);
    if (!url) throw new Error("Missing audio URL");
    this.formats = [url];
  };
  Audio.startYrpriEncoderTranscodingJob = createEncoder(
    "Audio",
    sequelize.models,
    createQueue,
  );
  Audio.startTranscodingJob = (media, done) =>
    Audio.startYrpriEncoderTranscodingJob(media, done);
  Audio.startTranscoding = (media, options, _req, res) =>
    startEncoding(media, options, res, (done) =>
      Audio.startTranscodingJob(media, done),
    );
  Audio.getYrpriEncoderTranscodingJobStatus = (_media, req, res) =>
    encodingStatus(sequelize.models, req, res);
  Audio.getTranscodingJobStatus = (media, req, res) =>
    Audio.getYrpriEncoderTranscodingJobStatus(media, req, res);
  Audio.addToPost = (media, options, done) =>
    attachToPost(sequelize.models, media, options, done);
  Audio.addToCollection = (media, options, done) => {
    if (options.postId) return Audio.addToPost(media, options, done);

    done("No collection to add to");
  };

  const load = (id: string | number | undefined) => {
    if (id == null) throw new Error("Missing media id");
    return Audio.findByPk(id, {
      attributes: [...Audio.defaultAttributesPublic, "user_id", "meta"],
      rejectOnEmpty: true,
    });
  };

  Audio.completeUploadAndAddToPoint = async (req, _res, options, done) => {
    try {
      const media = await load(options.audioId);
      if (!(await completeUpload(media, req)))
        return done("Could not get audio for wrong user");
      if (!options.pointId) throw new Error("Missing point id");
      const point = await sequelize.models.Point.findByPk(options.pointId, {
        rejectOnEmpty: true,
      });
      await point.addPointAudio(media);
    } catch (error) {
      return done(error);
    }
    done();
  };

  Audio.completeUploadAndAddToCollection = async (req, res, options) => {
    try {
      const media = await load(options.audioId);
      if (!(await completeUpload(media, req))) return res.sendStatus(401);
      await new Promise<void>((resolve, reject) =>
        Audio.addToCollection(media, options, (error) =>
          error ? reject(error) : resolve(),
        ),
      );
      res.sendStatus(200);
    } catch (error) {
      log.error("Could not add audio to collection", { error, options });
      res.sendStatus(500);
    }
  };

  return Audio;
}
