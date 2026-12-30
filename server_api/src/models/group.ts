import { recordReport, setupModerationData } from "./reports.js";
import { lastImageUrl } from "./imageAssociations.js";
import type { Group as GroupInstance } from "./instances.js";
import type { ModelRegistry, BackendSequelize, ColumnTypes } from "./types.js";
import type { Include } from "./joins.js";
import { Op, type Transaction } from "sequelize";

import async from "async";
import queue from "../services/workers/queue.cjs";
import _ from "lodash";
import log from "../utils/loggerTs.js";

export function masterGroupIncludes(models: ModelRegistry) {
  return [
    {
      model: models.Community,
      required: false,
      attributes: [
        "id",
        "theme_id",
        "name",
        "access",
        "google_analytics_code",
        "configuration",
        "only_admins_can_create_groups",
      ],
      include: [
        {
          model: models.Domain,
          attributes: ["id", "theme_id", "name"],
        },
      ],
    },
    {
      model: models.Group,
      required: false,
      as: "GroupFolder",
      attributes: ["id", "name"],
    },
    {
      model: models.Category,
      required: false,
      attributes: ["id", "name"],
      include: [
        {
          model: models.Image,
          required: false,
          as: "CategoryIconImages",
          attributes: models.Image.defaultAttributesPublic,
          order: [["updated_at", "asc"]],
        },
      ],
    },
    {
      model: models.Image,
      as: "GroupLogoImages",
      attributes: models.Image.defaultAttributesPublic,
      required: false,
    },
    {
      model: models.Image,
      as: "GroupHeaderImages",
      attributes: models.Image.defaultAttributesPublic,
      required: false,
    },
  ] satisfies Include<GroupInstance>[];
}

export default function defineGroup(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const Group = sequelize.define(
    "Group",
    {
      name: { type: DataTypes.STRING, allowNull: false },
      access: { type: DataTypes.INTEGER, allowNull: false },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      google_analytics_code: { type: DataTypes.STRING, allowNull: true },
      objectives: DataTypes.TEXT,
      message_for_new_idea: DataTypes.TEXT,
      message_to_users: DataTypes.TEXT,
      is_group_folder: { type: DataTypes.BOOLEAN, defaultValue: false },
      in_group_folder_id: { type: DataTypes.INTEGER, defaultValue: null },
      weight: { type: DataTypes.INTEGER, defaultValue: 0 },
      status: {
        type: DataTypes.STRING,
        allowNull: false,
        defaultValue: "active",
      },
      counter_posts: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_points: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_users: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_flags: { type: DataTypes.INTEGER, defaultValue: 0 },
      theme_id: { type: DataTypes.INTEGER, defaultValue: null },
      configuration: DataTypes.JSONB,
      private_access_configuration: {
        type: DataTypes.JSONB,
        allowNull: true,
      },
      language: { type: DataTypes.STRING, allowNull: true },
      data: DataTypes.JSONB,
    },
    {
      defaultScope: {
        where: {
          deleted: false,
        },
      },

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      underscored: true,

      tableName: "groups",

      indexes: [
        {
          fields: ["name"],
          where: {
            deleted: false,
          },
        },
        {
          fields: ["id", "deleted"],
        },
        {
          name: "groups_private_access_configuration_idx",
          fields: ["private_access_configuration"],
          using: "gin",
          concurrently: true,
          operator: "jsonb_path_ops",
        },
        {
          fields: ["configuration"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          name: "groups_idx_counter_users",
          fields: ["counter_users"],
        },
        {
          name: "groups_idx_counter_users_community_id_access_deleted",
          fields: ["counter_users", "community_id", "access", "deleted"],
        },
        {
          fields: ["community_id", "deleted", "in_group_folder_id"],
        },
        {
          fields: ["community_id", "deleted", "in_group_folder_id", "status"],
        },
        {
          fields: ["community_id", "deleted", "is_group_folder"],
        },
        {
          fields: ["community_id", "deleted", "is_group_folder", "access"],
        },
        {
          fields: ["deleted", "in_group_folder_id", "status", "access"],
        },
        {
          fields: [
            "community_id",
            "deleted",
            "in_group_folder_id",
            "status",
            "access",
          ],
        },
        {
          name: "ComDelComAccCountStatInGroup",
          fields: [
            "deleted",
            "community_id",
            "access",
            "counter_users",
            "status",
            "in_group_folder_id",
          ],
        },
        {
          fields: ["id", "deleted", "is_group_folder"],
        },
        {
          fields: ["deleted", "is_group_folder"],
        },
        {
          fields: ["id", "deleted", "in_group_folder_id"],
        },
        {
          fields: ["deleted", "in_group_folder_id"],
        },
      ],
    },
  );

  Group.associate = (models) => {
    Group.hasMany(models.Post, { foreignKey: "group_id" });
    Group.hasMany(models.Point, { foreignKey: "group_id" });
    Group.hasMany(models.Endorsement, { foreignKey: "group_id" });
    Group.hasMany(models.Category, { foreignKey: "group_id" });
    Group.belongsTo(models.Community, { foreignKey: "community_id" });
    Group.belongsTo(models.IsoCountry, { foreignKey: "iso_country_id" });
    Group.belongsTo(models.User, { foreignKey: "user_id" });
    Group.hasMany(models.Group, {
      as: "GroupFolders",
      foreignKey: "in_group_folder_id",
    });
    Group.belongsTo(models.Group, {
      as: "GroupFolder",
      foreignKey: "in_group_folder_id",
    });
    Group.belongsToMany(models.Image, { through: "GroupImage" });
    Group.belongsToMany(models.Video, {
      as: "GroupLogoVideos",
      through: "GroupLogoVideo",
    });
    Group.belongsToMany(models.Image, {
      as: "GroupLogoImages",
      through: "GroupLogoImage",
    });
    Group.belongsToMany(models.Video, {
      as: "GroupHtmlVideos",
      through: "GroupHtmlVideo",
    });
    Group.belongsToMany(models.Image, {
      as: "GroupHtmlImages",
      through: "GroupHtmlImage",
    });
    Group.belongsToMany(models.Image, {
      as: "GroupHeaderImages",
      through: "GroupHeaderImage",
    });
    Group.belongsToMany(models.User, {
      as: "GroupUsers",
      through: "GroupUser",
    });
    Group.belongsToMany(models.User, {
      as: "GroupAdmins",
      through: "GroupAdmin",
    });
    Group.belongsToMany(models.User, {
      as: "GroupPromoters",
      through: "GroupPromoter",
    });
    Group.hasMany(models.Campaign);
  };

  Group.ACCESS_PUBLIC = 0;
  Group.ACCESS_CLOSED = 1;
  Group.ACCESS_SECRET = 2;
  Group.ACCESS_OPEN_TO_COMMUNITY = 3;

  Group.masterGroupIncludes = masterGroupIncludes;

  Group.addVideosAndCommunityLinksToGroups = async (groups, done) => {
    const groupsById = new Map(groups.map((group) => [group.id, group]));
    const linked = new Map<number, (typeof groups)[number]>();
    for (const group of groups) {
      const link = group.configuration?.actAsLinkToCommunityId;
      if (link) linked.set(Number(link), group);
    }
    const collectedGroupIds = [...groupsById.keys()];
    const linkedCommunityIds = [...linked.keys()];
    try {
      const videos = await sequelize.models.Video.findAll({
        attributes: ["id", "formats", "viewable", "public_meta", "created_at"],
        include: [
          {
            model: sequelize.models.Image,
            as: "VideoImages",
            attributes: ["formats", "created_at"],
            required: false,
          },
          {
            model: sequelize.models.Group,
            where: {
              id: {
                [Op.in]: collectedGroupIds,
              },
            },
            as: "GroupLogoVideos",
            required: true,
            attributes: ["id"],
          },
        ],
        order: [
          [
            { model: sequelize.models.Image, as: "VideoImages" },
            "created_at",
            "asc",
          ],
        ],
      });
      for (const video of _.orderBy(videos, ["created_at"], ["asc"])) {
        const groupId = video.GroupLogoVideos?.[0]?.id;
        const group = groupId && groupsById.get(groupId);
        if (!group) continue;
        Object.assign(group, { GroupLogoVideos: [video] });
        Object.assign(group.dataValues ?? group, { GroupLogoVideos: [video] });
      }

      if (linkedCommunityIds.length) {
        const communities = await sequelize.models.Community.findAll({
          where: {
            id: { [Op.in]: linkedCommunityIds },
          },
          attributes: [
            "id",
            "name",
            "description",
            "counter_posts",
            "counter_points",
            "counter_users",
            "language",
          ],
          order: [
            [
              { model: sequelize.models.Image, as: "CommunityLogoImages" },
              "created_at",
              "asc",
            ],
          ],
          include: [
            {
              model: sequelize.models.Image,
              as: "CommunityLogoImages",
              attributes: sequelize.models.Image.defaultAttributesPublic,
              required: false,
            },
          ],
        });
        await async.eachLimit<(typeof communities)[number], unknown>(
          communities,
          20,
          (community, next) => {
            const group = linked.get(community.id);
            if (group)
              Object.assign(group.dataValues ?? group, {
                CommunityLink: community,
              });
            sequelize.models.Community.addVideosToCommunity(
              community,
              (error) => next(error),
            );
          },
        );
      }
    } catch (error) {
      return done(error);
    }
    done();
  };

  Group.addUserToGroupIfNeeded = async (
    groupId,
    req,
    done,
    transaction,
    canJoin,
  ) => {
    const userId = req.user?.id;
    if (!userId) return done(new Error("Missing user"));
    try {
      // Existing voters need no transaction or counter locks.
      if (!transaction) {
        const group = await Group.findByPk(groupId, { attributes: ["id"] });
        if (!group || (await group.hasGroupUser(userId))) return done();
      }

      // Imports retain counter locks across users. A first vote must wait
      // for each parent before inserting its unique membership row, or the
      // importer can wait on that row while the voter waits on the counter.
      const join = async (transaction: Transaction) => {
        const parent = {
          attributes: ["id"] as const,
          lock: transaction.LOCK.NO_KEY_UPDATE,
          transaction,
        };
        const group = await Group.findByPk(groupId, {
          ...parent,
          attributes: [
            "id",
            "community_id",
            "name",
            "in_group_folder_id",
            "user_id",
            "access",
            "configuration",
          ],
        });
        if (
          !group ||
          group.name === "hidden_public_group_for_domain_level_points"
        )
          return;
        if (canJoin && !(await canJoin(group, transaction))) return;
        const [, joinedGroup] = await sequelize
          .model("GroupUser")
          .findOrCreate({
            where: { GroupId: group.id, UserId: userId },
            transaction,
          });
        if (!joinedGroup) return;
        await group.increment("counter_users", { transaction });
        const community = await sequelize.models.Community.findByPk(
          group.community_id,
          parent,
        );
        if (community) {
          const [, joinedCommunity] = await sequelize
            .model("CommunityUser")
            .findOrCreate({
              where: { CommunityId: community.id, UserId: userId },
              transaction,
            });
          if (joinedCommunity)
            await community.increment("counter_users", { transaction });
        }
        const domain = await sequelize.models.Domain.findByPk(req.ypDomain.id, {
          ...parent,
          rejectOnEmpty: true,
        });
        const [, joinedDomain] = await sequelize
          .model("DomainUser")
          .findOrCreate({
            where: { DomainId: domain.id, UserId: userId },
            transaction,
          });
        if (joinedDomain)
          await domain.increment("counter_users", { transaction });
        if (group.in_group_folder_id)
          transaction.afterCommit(() => {
            queue.add(
              "delayed-job",
              { type: "recount-group-folder", groupId },
              "low",
            );
          });
      };
      if (transaction) await join(transaction);
      else await sequelize.transaction(join);
    } catch (error) {
      return done(error);
    }
    done();
  };

  Group.convertAccessFromRadioButtons = (body) => {
    let access = 0;
    if (body.public) {
      access = 0;
    } else if (body.closed) {
      access = 1;
    } else if (body.secret) {
      access = 2;
    } else if (body.open_to_community) {
      access = 3;
    }
    return access;
  };

  Group.prototype.simple = function () {
    return { id: this.id, name: this.name };
  };

  Group.prototype.updateAllExternalCounters = async function (
    _req,
    direction,
    column,
    done,
    transaction,
  ) {
    try {
      const community = await sequelize.models.Community.findByPk(
        this.community_id,
        {
          attributes: ["id", "domain_id"],
          transaction,
          lock: transaction?.LOCK.NO_KEY_UPDATE,
        },
      );
      const by = direction === "up" ? 1 : -1;
      // The request hostname can belong to a different domain. Follow
      // the same community and domain as the matching deletion.
      await community?.increment(column, { by, transaction });
      if (community?.domain_id)
        await sequelize.models.Domain.increment(column, {
          where: { id: community.domain_id },
          by,
          transaction,
        });
      if (this.in_group_folder_id) {
        const recount = () =>
          queue.add(
            "delayed-job",
            { type: "recount-group-folder", groupId: this.id },
            "low",
          );
        if (transaction) transaction.afterCommit(recount);
        else recount();
      }
    } catch (error) {
      return done(error);
    }
    done();
  };

  Group.prototype.setupLogoImage = async function (req, done) {
    const id = req.body.uploadedLogoImageId;
    if (!id || !req.user) return done();
    try {
      const image = await sequelize.models.Image.findOne({
        where: { id, user_id: req.user.id },
      });
      if (image) await this.addGroupLogoImage(image);
    } catch (error) {
      return done(error);
    }
    done();
  };

  Group.prototype.setupHeaderImage = async function (req, done) {
    const id = req.body.uploadedHeaderImageId;
    if (!id || !req.user) return done();
    try {
      const image = await sequelize.models.Image.findOne({
        where: { id, user_id: req.user.id },
      });
      if (image) await this.addGroupHeaderImage(image);
    } catch (error) {
      return done(error);
    }
    done();
  };

  Group.prototype.setupHtmlMedia = async (req, groupId, done) => {
    if (!req.body.staticHtml || !req.user) return done();
    try {
      const { media } = JSON.parse(req.body.staticHtml) as {
        media?: YpSimpleGroupMediaData[];
      };
      const group = await Group.findByPk(groupId, { attributes: ["id"] });
      if (!group) return done();
      for (const item of media ?? []) {
        const where = { id: item.id, user_id: req.user.id };
        if (item.type === "image") {
          const image = await sequelize.models.Image.findOne({ where });
          if (image && !(await group.hasGroupHtmlImage(image)))
            await group.addGroupHtmlImage(image);
        } else if (item.type === "video") {
          const video = await sequelize.models.Video.findOne({ where });
          if (video && !(await group.hasGroupHtmlVideo(video)))
            await group.addGroupHtmlVideo(video);
        }
      }
    } catch (error) {
      log.error("Could not attach static HTML media", { error });
    }
    done();
  };

  Group.prototype.getImageFormatUrl = function (formatId) {
    return lastImageUrl(this.GroupLogoImages, formatId);
  };

  Group.prototype.setupImages = function (req, groupId, done) {
    async.parallel<void, unknown>(
      [
        (next) => this.setupLogoImage(req, next),
        (next) => this.setupHeaderImage(req, next),
        (next) => {
          void this.setupHtmlMedia(req, groupId, next);
        },
      ],
      (error) => done(error),
    );
  };

  Group.prototype.setupModerationData = setupModerationData;
  Group.prototype.report = async function (req, source, done) {
    recordReport(this, req, source, {
      type: "estimate-collection-toxicity",
      collectionId: this.id,
      collectionType: "group",
    });
    try {
      await this.save();
      await this.increment("counter_flags");
    } catch (error) {
      return done(error);
    }
    done();
  };

  return Group;
}
