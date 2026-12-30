import { attachImage } from "./imageAssociations.js";
import type { BackendSequelize, ColumnTypes } from "./types.js";
import async from "async";

export default function defineOrganization(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const Organization = sequelize.define(
    "Organization",
    {
      name: { type: DataTypes.STRING, allowNull: false },
      description: DataTypes.TEXT,
      address: DataTypes.TEXT,
      phone_number: DataTypes.STRING,
      access: { type: DataTypes.INTEGER, allowNull: false }, // 0: public, 1: closed, 2: secret
      status: {
        type: DataTypes.STRING,
        allowNull: false,
        defaultValue: "active",
      },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      website: DataTypes.TEXT,
      ip_address: { type: DataTypes.STRING, allowNull: false },
      user_agent: { type: DataTypes.TEXT, allowNull: false },
      weight: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_users: { type: DataTypes.INTEGER, defaultValue: 0 },
      theme_id: { type: DataTypes.INTEGER, defaultValue: 0 },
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

      indexes: [
        {
          name: "organizations_idx_id_deleted",
          fields: ["id", "deleted"],
        },
        {
          name: "organizations_idx_deleted",
          fields: ["deleted"],
        },
      ],

      tableName: "organizations",
    },
  );

  Organization.associate = (models) => {
    Organization.belongsTo(models.Domain, { foreignKey: "domain_id" });
    Organization.belongsTo(models.Community, { foreignKey: "community_id" });
    Organization.belongsTo(models.User, { foreignKey: "user_id" });
    Organization.belongsToMany(models.Image, {
      as: "OrgLogoImgs",
      through: "OrganizationLogoImage",
    });
    Organization.belongsToMany(models.Image, {
      as: "OrganizationHeaderImages",
      through: "OrganizationHeaderImage",
    });
    Organization.belongsToMany(models.User, {
      as: "OrganizationUsers",
      through: "OrganizationUser",
    });
    Organization.belongsToMany(models.User, {
      as: "OrganizationAdmins",
      through: "OrganizationAdmin",
    });
  };

  Organization.ACCESS_PUBLIC = 0;
  Organization.ACCESS_CLOSED = 1;
  Organization.ACCESS_SECRET = 2;

  Organization.convertAccessFromRadioButtons = (body) => {
    let access = 0;
    if (body.public) {
      access = 0;
    } else if (body.closed) {
      access = 1;
    } else if (body.secret) {
      access = 2;
    }
    return access;
  };

  Organization.prototype.simple = function () {
    return { id: this.id, name: this.name };
  };

  Organization.prototype.updateAllExternalCounters = async function (
    req,
    direction,
    column,
    done,
    transaction,
  ) {
    try {
      const method = direction === "up" ? "increment" : "decrement";
      await req.ypDomain[method](column, { transaction });
    } catch (error) {
      return done(error);
    }
    done();
  };

  Organization.prototype.setupLogoImage = function (body, done) {
    attachImage(
      sequelize.models.Image,
      body.uploadedLogoImageId,
      (image) => this.addOrgLogoImg(image),
      done,
    );
  };

  Organization.prototype.setupHeaderImage = function (body, done) {
    attachImage(
      sequelize.models.Image,
      body.uploadedHeaderImageId,
      (image) => this.addOrganizationHeaderImage(image),
      done,
    );
  };

  Organization.prototype.setupImages = function (body, done) {
    async.parallel<void, unknown>(
      [
        (next) => this.setupLogoImage(body, next),
        (next) => this.setupHeaderImage(body, next),
      ],
      (error) => done(error),
    );
  };

  return Organization;
}
