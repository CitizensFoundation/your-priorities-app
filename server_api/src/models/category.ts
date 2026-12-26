import async from "async";
import type { BackendSequelize, ColumnTypes } from "./types.js";

export default function defineCategory(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const Category = sequelize.define(
    "Category",
    {
      name: { type: DataTypes.STRING, allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: false },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      icon_file_name: DataTypes.STRING,
      language: { type: DataTypes.STRING, allowNull: true },
    },
    {
      underscored: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "categories",

      defaultScope: {
        where: {
          deleted: false,
        },
      },

      indexes: [
        {
          fields: ["id", "deleted"],
        },
        {
          fields: ["name", "deleted"],
        },
        {
          name: "categories_idx_deleted_group_id",
          fields: ["deleted", "group_id"],
        },
        {
          name: "categories_idx_deleted",
          fields: ["deleted"],
        },
      ],

      timestamps: true,
    },
  );

  Category.associate = (models) => {
    Category.hasMany(models.Post);
    Category.belongsTo(models.Group, { foreignKey: "group_id" });
    Category.belongsToMany(models.Image, {
      as: "CategoryIconImages",
      through: "CategoryIconImage",
    });
    Category.belongsToMany(models.Image, {
      as: "CategoryHeaderImages",
      through: "CategoryHeaderImage",
    });
  };

  Category.prototype.setupIconImage = async function (body, done) {
    try {
      if (body.uploadedIconImageId) {
        const image = await sequelize.models.Image.findByPk(
          body.uploadedIconImageId,
        );
        if (image) await this.addCategoryIconImage(image);
      }
    } catch (error) {
      return done(error);
    }
    done();
  };

  Category.prototype.setupHeaderImage = async function (body, done) {
    try {
      if (body.uploadedHeaderImageId) {
        const image = await sequelize.models.Image.findByPk(
          body.uploadedHeaderImageId,
        );
        if (image) await this.addCategoryHeaderImage(image);
      }
    } catch (error) {
      return done(error);
    }
    done();
  };

  Category.prototype.setupImages = function (body, done) {
    async.parallel<void, unknown>(
      [
        (next) => this.setupIconImage(body, next),
        (next) => this.setupHeaderImage(body, next),
      ],
      (error) => done(error),
    );
  };

  return Category;
}
