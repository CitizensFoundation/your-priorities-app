import { scopes } from "./scopes.js";
import { completed } from "../utils/callback.js";
import { clientFields } from "../httpTypes.js";
import type { BackendSequelize, ColumnTypes } from "./types.js";

import { loadAuthorOrganizations } from "./organizationUsers.js";
import { attachVideos, loadVideos, setVideos } from "./contentVideos.js";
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

      scopes: scopes.Post,
      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "posts",
    },
  );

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
            required: false,
            include: [
              {
                model: sequelize.models.Image,
                required: false,
                as: "CategoryIconImages",
                attributes: ["id", "formats"],
                order: [["updated_at", "asc"]],
              },
            ],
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
    transaction,
  ) {
    this.updateAllExternalCountersBy(
      req,
      direction,
      column,
      1,
      done,
      transaction,
    );
  };
  Post.prototype.updateAllExternalCountersBy = async function (
    req,
    direction,
    column,
    amount,
    done,
    transaction,
  ) {
    if (!amount || amount <= 0) return done();
    try {
      // Wait for any transfer before reading the group's community.
      const group = await sequelize.models.Group.findByPk(this.group_id, {
        transaction,
        lock: transaction?.LOCK.NO_KEY_UPDATE,
      });
      if (!group) return done(new Error("Post group not found"));
      if (direction === "up")
        await group.increment(column, { by: amount, transaction });
      else {
        const current = group[column] ?? 0;
        if (current > 0)
          await group.decrement(column, {
            by: Math.min(current, amount),
            transaction,
          });
      }
      group.updateAllExternalCounters(
        req,
        direction,
        column,
        done,
        transaction,
      );
    } catch (error) {
      done(error);
    }
  };
  Post.prototype.setupHeaderImage = function (body, done, transaction) {
    attachImage(
      sequelize.models.Image,
      body.uploadedHeaderImageId,
      (image) => this.addPostHeaderImage(image, { transaction }),
      done,
      transaction,
    );
  };
  Post.prototype.getImageFormatUrl = function (formatId) {
    return lastImageUrl(this.PostHeaderImages, formatId);
  };
  Post.prototype.setupImages = function (body, done, transaction) {
    this.setupHeaderImage(body, done, transaction);
  };

  Post.prototype.setupAfterSave = async function (
    req,
    _res,
    done,
    transaction,
  ) {
    if (!req.user) return done(new Error("Post requires an author"));
    try {
      await sequelize.models.PostRevision.create(
        {
          name: this.name,
          description: this.description,
          user_id: req.user.id,
          post_id: this.id,
        },
        { transaction },
      );
      if (req.body.pointFor) {
        const point = await sequelize.models.Point.create(
          {
            group_id: this.group_id,
            post_id: this.id,
            content: req.body.pointFor,
            value: 1,
            user_id: req.user.id,
            status: this.status,
            ...clientFields(req),
            data: pointMetadata(req.body),
          },
          { transaction },
        );
        await sequelize.models.PointRevision.create(
          {
            point_id: point.id,
            content: point.content,
            value: point.value,
            user_id: req.user.id,
            status: this.status,
            user_agent: point.user_agent,
            ip_address: point.ip_address,
          },
          { transaction },
        );
        await this.increment("counter_points", { transaction });
        await completed((next) =>
          this.updateAllExternalCounters(
            req,
            "up",
            "counter_points",
            next,
            transaction,
          ),
        );
        const schedule = () => {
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
        };
        if (transaction) transaction.afterCommit(schedule);
        else schedule();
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
  Post.setVideosForPosts = (records, done) =>
    setVideos(sequelize.models, "PostVideos", records, done);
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
