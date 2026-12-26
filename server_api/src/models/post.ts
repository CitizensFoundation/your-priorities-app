import type { BackendSequelize, ColumnTypes } from "./types.js";
import { Op } from "sequelize";

import { loadAuthorOrganizations } from "./organizationUsers.js";
import { attachVideos, loadVideos } from "./contentVideos.js";
import { recordReport, setupModerationData } from "./reports.js";
import { attachImage, lastImageUrl } from "./imageAssociations.js";
import { pointMetadata } from "./pointWriting.js";
import queue from "../services/workers/queue.cjs";
import log from "../utils/loggerTs.js";

export default function definePost(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const Post = sequelize.define(
    "Post",
    {
      content_type: { type: DataTypes.INTEGER, allowNull: false },
      name: { type: DataTypes.STRING, allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: false },
      status: { type: DataTypes.STRING, allowNull: false },
      official_status: {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: 0,
      },
      ip_address: { type: DataTypes.STRING, allowNull: false },
      user_agent: { type: DataTypes.TEXT, allowNull: false },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      deleted_at: { type: DataTypes.DATE, allowNull: true },
      status_changed_at: { type: DataTypes.DATE, allowNull: true },
      official_status_changed_at: { type: DataTypes.DATE, allowNull: true },
      counter_endorsements_up: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_endorsements_down: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_points: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_all_activities: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_main_activities: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_impressions: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_flags: { type: DataTypes.INTEGER, defaultValue: 0 },
      data: DataTypes.JSONB,
      public_data: DataTypes.JSONB,
      position: DataTypes.INTEGER,
      location: DataTypes.JSONB,
      cover_media_type: DataTypes.STRING,
      legacy_post_id: DataTypes.INTEGER,
      user_interaction_profile: DataTypes.JSONB,
      language: { type: DataTypes.STRING, allowNull: true },
    },
    {
      defaultScope: {
        where: {
          deleted: false,
          status: "published",
        },
      },

      indexes: [
        {
          name: "posts_idx_deleted_status_id",
          fields: ["deleted", "status", "id"],
        },
        {
          name: "posts_idx_deleted_status",
          fields: ["deleted", "status"],
        },
        {
          name: "published_by_official_status",
          fields: ["group_id", "official_status", "deleted"],
          where: {
            status: "published",
          },
        },
        {
          name: "published_by_official_status_w_category",
          fields: ["group_id", "official_status", "deleted", "category_id"],
          where: {
            status: "published",
          },
        },
        {
          name: "all_statuses_by_official_status",
          fields: ["group_id", "official_status", "deleted", "status"],
        },
        {
          name: "all_statuses_by_official_status_w_category",
          fields: [
            "group_id",
            "official_status",
            "deleted",
            "status",
            "category_id",
          ],
        },
        {
          fields: ["data"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["public_data"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["location"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["user_interaction_profile"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["user_id", "group_id", "deleted"],
        },
        {
          fields: ["user_id", "group_id", "deleted", "status"],
        },
        {
          fields: ["id", "deleted", "status"],
        },
        {
          fields: ["id", "deleted"],
        },
        {
          fields: ["user_id", "deleted", "status"],
        },
        {
          name: "posts_idx_counter_points_group_id_deleted",
          fields: ["counter_points", "group_id", "deleted"],
        },
        {
          name: "posts_idx_created_at_group_id_deleted",
          fields: ["created_at", "group_id", "deleted"],
        },
      ],

      scopes: {
        open: {
          where: {
            official_status: 0,
            deleted: false,
            status: "published",
          },
        },
        not_open: {
          where: {
            official_status: {
              [Op.in]: [-2, -1, 1, 2],
            },
            deleted: false,
            status: "published",
          },
        },
        finished: {
          where: {
            official_status: {
              [Op.in]: [-2, -1, 2],
            },
            deleted: false,
            status: "published",
          },
        },
        successful: {
          where: {
            official_status: 2,
            deleted: false,
            status: "published",
          },
        },
        compromised: {
          where: {
            official_status: -991,
            deleted: false,
            status: "published",
          },
        },
        failed: {
          where: {
            official_status: {
              [Op.in]: [-2],
            },
            deleted: false,
            status: "published",
          },
        },
        in_progress: {
          where: {
            official_status: {
              [Op.in]: [-1, 1],
            },
            deleted: false,
            status: "published",
          },
        },
      },

      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "posts",
    },
  );

  Post.defaultAttributesPublic = [
    "id",
    "content_type",
    "name",
    "description",
    "status",
    "deleted",
    "status_changed_at",
    "official_status_changed_at",
    "counter_endorsements_up",
    "counter_endorsements_down",
    "counter_points",
    "public_data",
    "position",
    "location",
    "cover_media_type",
    "legacy_post_id",
    "language",
  ];

  Post.associate = (models) => {
    Post.hasMany(models.Point);
    Post.hasMany(models.Endorsement);
    Post.hasMany(models.PostRevision);
    Post.hasMany(models.Rating);
    Post.belongsTo(models.Category, { foreignKey: "category_id" });
    Post.belongsTo(models.User, { foreignKey: "user_id" });
    Post.belongsTo(models.Group, { foreignKey: "group_id" });
    Post.belongsToMany(models.Image, {
      as: "PostImages",
      through: "PostImage",
    });
    Post.belongsToMany(models.Image, {
      as: "PostHeaderImages",
      through: "PostHeaderImage",
    });
    Post.belongsToMany(models.Image, {
      as: "PostUserImages",
      through: "PostUserImage",
    });
    Post.belongsToMany(models.Video, {
      as: "PostVideos",
      through: "PostVideo",
    });
    Post.belongsToMany(models.Audio, {
      as: "PostAudios",
      through: "PostAudio",
    });
  };

  Post.CONTENT_IDEA = 0;
  Post.CONTENT_STORY = 1;
  Post.CONTENT_NEWSFEED = 2;
  Post.CONTENT_PERSON = 3;
  Post.CONTENT_BLOG = 4;
  Post.CONTENT_QUESTION = 5;
  Post.CONTENT_SURVEY = 6;
  Post.CONTENT_AGENT_CONVERSATION = 7;

  Post.getSearchVector = () => {
    return "PostText";
  };

  Post.addFullTextIndex = async () => {
    if (sequelize.getDialect() !== "postgres") return;
    try {
      const columns = await sequelize
        .getQueryInterface()
        .describeTable("posts");
      if (columns.PostText) return;
      await sequelize.transaction(async (transaction) => {
        for (const sql of [
          `ALTER TABLE "posts" ADD COLUMN "PostText" TSVECTOR`,
          `UPDATE "posts" SET "PostText" = to_tsvector('english', name || ' ' || description)`,
          `CREATE INDEX post_search_idx ON "posts" USING gin("PostText")`,
          `CREATE TRIGGER post_vector_update BEFORE INSERT OR UPDATE ON "posts" FOR EACH ROW EXECUTE PROCEDURE tsvector_update_trigger("PostText", 'pg_catalog.english', name, description)`,
        ])
          await sequelize.query(sql, { transaction });
      });
    } catch (error) {
      log.error("Unable to initialize post search", { error });
    }
  };

  Post.search = async (query, groupId) => {
    if (sequelize.getDialect() !== "postgres") return [];
    if (query) {
      const tsQuery = query
        .split(/\s+/)
        .map((term) => term + ":*")
        .join(" & ");
      return sequelize.models.Post.findAll({
        order: [
          ["created_at", "DESC"],
          [
            { model: sequelize.models.Video, as: "PostVideos" },
            "updated_at",
            "desc",
          ],
          [
            { model: sequelize.models.Video, as: "PostVideos" },
            { model: sequelize.models.Image, as: "VideoImages" },
            "updated_at",
            "asc",
          ],
        ],
        where: sequelize.literal(
          `"PostText" @@ to_tsquery('english', ` +
            sequelize.escape(tsQuery) +
            ")",
        ),
        limit: 1024,
        attributes: [
          "id",
          "name",
          "description",
          "public_data",
          "status",
          "content_type",
          "official_status",
          "counter_endorsements_up",
          "cover_media_type",
          "counter_endorsements_down",
          "group_id",
          "language",
          "counter_points",
          "counter_flags",
          "location",
          "created_at",
          "category_id",
        ],
        include: [
          {
            model: sequelize.models.Category,
            attributes: { exclude: ["ip_address", "user_agent"] },
            required: false,
            include: [
              {
                model: sequelize.models.Image,
                required: false,
                as: "CategoryIconImages",
                attributes: ["id", "formats"],
                order: [
                  [
                    { model: sequelize.models.Image, as: "CategoryIconImages" },
                    "updated_at",
                    "asc",
                  ],
                ],
              },
            ],
          },
          {
            model: sequelize.models.PostRevision,
            required: false,
          },
          {
            model: sequelize.models.Point,
            attributes: ["id", "content"],
            required: false,
          },
          {
            model: sequelize.models.Image,
            as: "PostHeaderImages",
            attributes: ["id", "formats", "updated_at"],
            required: false,
          },
          {
            model: sequelize.models.Video,
            attributes: [
              "id",
              "formats",
              "updated_at",
              "viewable",
              "public_meta",
            ],
            as: "PostVideos",
            required: false,
            include: [
              {
                model: sequelize.models.Image,
                as: "VideoImages",
                attributes: ["formats", "updated_at"],
                required: false,
              },
            ],
          },
          {
            model: sequelize.models.Group,
            required: true,
            attributes: ["id", "configuration", "name", "theme_id", "access"],
            where: {
              id: groupId,
            },
          },
        ],
      });
    } else {
      log.info("No query to search");
      return [];
    }
  };

  Post.prototype.simple = function () {
    return { id: this.id, name: this.name };
  };

  Post.prototype.updateAllExternalCounters = function (
    req,
    direction,
    column,
    done,
  ) {
    this.updateAllExternalCountersBy(req, direction, column, 1, done);
  };
  Post.prototype.updateAllExternalCountersBy = async function (
    req,
    direction,
    column,
    amount,
    done,
  ) {
    if (!amount || amount <= 0) return done();
    try {
      const group = await sequelize.models.Group.findByPk(
        this.group_id ?? undefined,
      );
      if (!group) return done(new Error("Post group not found"));
      if (direction === "up") await group.increment(column, { by: amount });
      else {
        const current = group[column] ?? 0;
        if (current > 0)
          await group.decrement(column, { by: Math.min(current, amount) });
      }
      group.updateAllExternalCounters(req, direction, column, done);
    } catch (error) {
      done(error);
    }
  };
  Post.prototype.setupHeaderImage = function (body, done) {
    attachImage(
      sequelize.models.Image,
      body.uploadedHeaderImageId,
      (image) => this.addPostHeaderImage(image),
      done,
    );
  };
  Post.prototype.getImageFormatUrl = function (formatId) {
    return lastImageUrl(this.PostHeaderImages, formatId);
  };
  Post.prototype.setupImages = function (body, done) {
    this.setupHeaderImage(body, done);
  };

  Post.prototype.setupAfterSave = async function (req, _res, done) {
    if (!req.user) return done(new Error("Post requires an author"));
    try {
      await sequelize.models.PostRevision.create({
        name: this.name,
        description: this.description,
        user_id: req.user.id,
        post_id: this.id,
      });
      if (req.body.pointFor) {
        const point = await sequelize.models.Point.create({
          group_id: this.group_id,
          post_id: this.id,
          content: req.body.pointFor,
          value: 1,
          user_id: req.user.id,
          status: this.status,
          user_agent: req.useragent?.source,
          ip_address: req.clientIp,
          data: pointMetadata(req.body),
        });
        await sequelize.models.PointRevision.create({
          point_id: point.id,
          content: point.content,
          value: point.value,
          user_id: req.user.id,
          status: this.status,
          user_agent: point.user_agent,
          ip_address: point.ip_address,
        });
        queue.add(
          "process-moderation",
          { type: "estimate-point-toxicity", pointId: point.id },
          "high",
        );
        queue.add(
          "process-similarities",
          { type: "update-collection", pointId: point.id },
          "low",
        );
        await new Promise<void>((resolve, reject) =>
          this.updateAllExternalCounters(req, "up", "counter_points", (err) =>
            err ? reject(err) : resolve(),
          ),
        );
        await this.increment("counter_points");
      }
    } catch (error) {
      return done(error);
    }
    done();
  };
  Post.addVideosToAllPosts = (posts, videos) =>
    attachVideos("PostVideos", posts, videos);

  Post.setOrganizationUsersForPosts = (records, done) =>
    loadAuthorOrganizations(sequelize.models, records, done);
  Post.setVideosForPosts = (records, done) => {
    Post.getVideosForPosts(
      records.map((record) => record.id),
      (error, videos) => {
        if (error) return done(error);
        if (videos) attachVideos("PostVideos", records, videos);
        done();
      },
    );
  };
  Post.getVideosForPosts = (ids, done) =>
    loadVideos(sequelize.models, "PostVideos", ids, done);
  Post.addVideosToAllActivityPosts = (activities, videos) =>
    attachVideos(
      "PostVideos",
      activities.flatMap((item) => (item.Post ? [item.Post] : [])),
      videos,
      true,
    );

  Post.prototype.setupModerationData = setupModerationData;
  Post.prototype.report = async function (req, source, done) {
    recordReport(this, req, source, {
      type: "estimate-post-toxicity",
      postId: this.id,
    });
    try {
      await this.save();
      await this.increment("counter_flags");
    } catch (error) {
      return done(error);
    }
    if (req?.disableNotification === true) return done();
    const group = this.Group;
    sequelize.models.AcActivity.createActivity(
      {
        type: "activity.report.content",
        userId: req?.user?.id ?? null,
        postId: this.id,
        groupId: this.group_id,
        communityId: group?.Community?.id ?? null,
        domainId: group?.Community?.Domain?.id ?? null,
      },
      done,
    );
  };

  return Post;
}
