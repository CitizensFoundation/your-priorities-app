import { scopes } from "./scopes.js";
import type { Transaction } from "sequelize";
import type { BackendSequelize, ColumnTypes, Database } from "./types.js";
import type { Post } from "./instances.js";
import type { BulkConfig, BulkPost } from "./documents.js";

export function statusEntry(
  post: Pick<Post, "id" | "name" | "location" | "official_status">,
): BulkPost {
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

/** Read after locking the update row. A pending dispatch means the plan
 * has committed even though Redis has not accepted every activity yet. */
export async function hasPendingBulkDispatches(
  db: Pick<Database, "BulkStatusDispatch">,
  id: number,
  transaction: Transaction,
) {
  return !!(await db.BulkStatusDispatch.findOne({
    where: { bulk_status_update_id: id },
    attributes: ["activity_id"],
    transaction,
  }));
}

// Only the worker writes dispatch state. Keep it separate from the public,
// administrator-editable update configuration.
export function defineBulkStatusDispatch(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  return sequelize.define(
    "BulkStatusDispatch",
    {
      bulk_status_update_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
        primaryKey: true,
      },
      activity_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
        primaryKey: true,
      },
      lease_until: DataTypes.DATE,
    },
    { tableName: "bulk_status_dispatches", timestamps: false },
  );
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
      scopes: scopes.BulkStatusUpdate,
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
