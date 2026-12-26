import type { BackendSequelize, ColumnTypes } from "./types.js";
import { loadAuthorOrganizations } from "./organizationUsers.js";
import { attachVideos, loadVideos } from "./contentVideos.js";
import { recordReport, setupModerationData } from "./reports.js";
import { savePoint } from "./pointWriting.js";
export default function definePoint(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const Point = sequelize.define(
    "Point",
    {
      name: { type: DataTypes.STRING, allowNull: true },
      content_type: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      content: { type: DataTypes.TEXT, allowNull: false },
      status: { type: DataTypes.STRING, allowNull: false },
      value: { type: DataTypes.INTEGER, allowNull: false },
      website: DataTypes.STRING,
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      deleted_at: { type: DataTypes.DATE, allowNull: true },
      ip_address: { type: DataTypes.STRING, allowNull: false },
      user_agent: { type: DataTypes.TEXT, allowNull: false },
      counter_revisions: { type: DataTypes.INTEGER, defaultValue: 1 },
      counter_quality_up: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_quality_down: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_flags: { type: DataTypes.INTEGER, defaultValue: 0 },
      embed_data: DataTypes.JSONB,
      data: DataTypes.JSONB,
      public_data: DataTypes.JSONB,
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
          fields: ["post_id"],
          where: {
            deleted: false,
          },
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
          fields: ["image_id"],
          where: {
            deleted: false,
          },
        },
        {
          fields: ["post_status_change_id"],
          where: {
            deleted: false,
          },
        },
        {
          fields: ["parent_point_id"],
          where: {
            deleted: false,
          },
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
          fields: ["post_id", "deleted", "status"],
        },
        {
          fields: ["post_id", "deleted", "status", "created_at"],
        },
        {
          name: "points_idx_deleted_status_id",
          fields: ["deleted", "status", "id"],
        },

        {
          name: "points_idx_deleted_status",
          fields: ["deleted", "status"],
        },
      ],

      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "points",
    },
  );

  Point.defaultAttributesPublic = [
    "id",
    "name",
    "content_type",
    "content",
    "status",
    "value",
    "website",
    "deleted",
    "counter_revisions",
    "counter_quality_up",
    "embed_data",
    "counter_quality_down",
    "public_data",
    "language",
  ];

  Point.associate = (models) => {
    Point.belongsTo(sequelize.models.PostStatusChange, {
      foreignKey: "post_status_change_id",
    });
    Point.belongsTo(sequelize.models.Post, { foreignKey: "post_id" });
    Point.belongsTo(sequelize.models.Community, { foreignKey: "community_id" });
    Point.belongsTo(sequelize.models.Domain, { foreignKey: "domain_id" });
    Point.belongsTo(sequelize.models.User, { foreignKey: "user_id" });
    Point.belongsTo(sequelize.models.Image, { foreignKey: "image_id" });
    Point.belongsTo(sequelize.models.Point, {
      as: "ParentPoint",
      foreignKey: "parent_point_id",
    });
    Point.belongsTo(sequelize.models.Group, { foreignKey: "group_id" });
    Point.hasMany(sequelize.models.PointRevision);
    Point.hasMany(sequelize.models.PointQuality);
    Point.belongsToMany(models.Video, {
      as: "PointVideos",
      through: "PointVideo",
    });
    Point.belongsToMany(models.Audio, {
      as: "PointAudios",
      through: "PointAudio",
    });
  };

  Point.CONTENT_DEBATE = 0;
  Point.CONTENT_NEWS_STORY = 1;
  Point.CONTENT_COMMENT = 2;

  Point.createComment = (req, input, done) =>
    savePoint(sequelize.models, req, input, (error) => done(error));
  Point.createNewsStory = (req, input, done) =>
    savePoint(sequelize.models, req, input, done);

  Point.setOrganizationUsersForPoints = (records, done) =>
    loadAuthorOrganizations(sequelize.models, records, done);
  Point.setVideosForPoints = (records, done) => {
    Point.getVideosForPoints(
      records.map((record) => record.id),
      (error, videos) => {
        if (error) return done(error);
        if (videos) attachVideos("PointVideos", records, videos);
        done();
      },
    );
  };
  Point.getVideosForPoints = (ids, done) =>
    loadVideos(sequelize.models, "PointVideos", ids, done);
  Point.addVideosToAllActivityPoints = (activities, videos) =>
    attachVideos(
      "PointVideos",
      activities.flatMap((item) => (item.Point ? [item.Point] : [])),
      videos,
      true,
    );

  Point.prototype.setupModerationData = setupModerationData;
  Point.prototype.report = async function (req, source, post, done) {
    recordReport(this, req, source, {
      type: "estimate-point-toxicity",
      pointId: this.id,
    });
    try {
      await this.save();
      await this.increment("counter_flags");
    } catch (error) {
      return done(error);
    }
    if (req?.disableNotification === true) return done();
    const group = post?.Group;
    sequelize.models.AcActivity.createActivity(
      {
        type: "activity.report.content",
        userId: req?.user?.id ?? null,
        pointId: this.id,
        postId: post?.id ?? this.post_id,
        groupId: group?.id ?? this.group_id,
        communityId: group?.Community?.id ?? null,
        domainId: group?.Community?.Domain?.id ?? null,
      },
      done,
    );
  };

  return Point;
}
