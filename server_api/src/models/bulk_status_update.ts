import type { BackendSequelize, ColumnTypes } from "./types.js";
import type { Post } from "./instances.js";
import type { BulkConfig, BulkPost } from "./documents.js";

export function statusEntry(post: Post): BulkPost {
  return {
    id: post.id,
    name: post.name,
    location: post.location,
    currentOfficialStatus: post.official_status,
    newOfficialStatus: null,
    selectedTemplateTitle: null,
    uniqueStatusMessage: null,
    moveToGroupId: null,
  };
}

export default function defineBulkStatusUpdate(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const BulkStatusUpdate = sequelize.define(
    "BulkStatusUpdate",
    {
      config: { type: DataTypes.JSONB, allowNull: true },
      templates: { type: DataTypes.JSONB, allowNull: true },
      name: { type: DataTypes.STRING, allowNull: false },
      sent_at: { type: DataTypes.DATE },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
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

      tableName: "bulk_status_updates",
    },
  );

  BulkStatusUpdate.associate = (models) => {
    BulkStatusUpdate.belongsTo(models.Group, { foreignKey: "group_id" });
    BulkStatusUpdate.belongsTo(models.Community, {
      foreignKey: "community_id",
    });
    BulkStatusUpdate.belongsTo(models.User, { foreignKey: "user_id" });
  };

  BulkStatusUpdate.prototype.initializeConfig = async function (
    emailHeader,
    emailFooter,
    done,
  ) {
    const config: BulkConfig = { groups: [], emailHeader, emailFooter };
    try {
      const groups = await sequelize.models.Group.findAll({
        where: { community_id: this.community_id },
      });
      for (const group of groups) {
        const posts = await sequelize.models.Post.findAll({
          where: { group_id: group.id },
        });
        config.groups.push({
          id: group.id,
          name: group.name,
          posts: posts.map(statusEntry),
        });
      }
    } catch (error) {
      return done(error);
    }
    done(null, config);
  };

  return BulkStatusUpdate;
}
