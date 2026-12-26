import type { BackendSequelize, ColumnTypes } from "./types.js";
import async from "async";
import { attachIdentityMethods } from "./userIdentity.js";
import { attachImage } from "./imageAssociations.js";

import bcrypt from "bcrypt";

export default function defineUser(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const User = sequelize.define(
    "User",
    {
      name: { type: DataTypes.STRING, allowNull: false },
      email: { type: DataTypes.STRING, allowNull: true },
      status: { type: DataTypes.STRING, allowNull: false },
      ssn: DataTypes.STRING,
      age_group: DataTypes.STRING,
      post_code: DataTypes.STRING,
      my_gender: DataTypes.STRING,
      description: DataTypes.TEXT,
      profile_data: DataTypes.JSONB,
      private_profile_data: DataTypes.JSONB,
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      facebook_id: DataTypes.BIGINT,
      facebook_profile: DataTypes.JSONB,
      twitter_id: DataTypes.BIGINT,
      twitter_profile: DataTypes.JSONB,
      google_id: DataTypes.BIGINT,
      google_profile: DataTypes.JSONB,
      github_id: DataTypes.BIGINT,
      github_profile: DataTypes.JSONB,
      buddy_icon_file_name: DataTypes.STRING,
      twitter_profile_image_url: DataTypes.STRING,
      encrypted_password: DataTypes.STRING,
      default_locale: DataTypes.STRING,
      reset_password_token: DataTypes.STRING,
      reset_password_expires: DataTypes.DATE,
      notifications_settings: { type: DataTypes.JSONB },
      interaction_profile: DataTypes.JSONB,
      counter_login: { type: DataTypes.INTEGER, defaultValue: 0 },
      last_login_at: DataTypes.DATE,
      social_points: DataTypes.INTEGER,
      legacy_user_id: DataTypes.INTEGER,
      legacy_new_domain_id: DataTypes.INTEGER,
      theme_id: { type: DataTypes.INTEGER, defaultValue: null },
      legacy_passwords_disabled: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },
      privacy_settings: DataTypes.JSONB,
      ignore_list: DataTypes.JSONB,
    },
    {
      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "users",

      defaultScope: {
        where: {
          deleted: false,
          status: "active",
        },
      },
      indexes: [
        {
          unique: true,
          fields: ["email"],
        },
        {
          name: "users_idx_deleted_status",
          fields: ["deleted", "status"],
        },
        {
          fields: ["interaction_profile"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["ssn"],
        },
        {
          fields: ["facebook_id"],
        },
        {
          fields: ["notifications_settings"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          fields: ["id", "deleted"],
        },
        {
          fields: ["id", "deleted", "status"],
        },
      ],
    },
  );

  User.associate = (models) => {
    User.hasMany(models.Post);
    User.hasMany(models.Point);
    User.hasMany(models.Endorsement);
    User.hasMany(models.PointQuality);
    User.hasMany(models.UserLegacyPassword);
    User.belongsToMany(models.Group, {
      as: "GroupUsers",
      through: "GroupUser",
    });
    User.belongsToMany(models.Community, {
      as: "CommunityUsers",
      through: "CommunityUser",
    });
    User.belongsToMany(models.Domain, {
      as: "DomainUsers",
      through: "DomainUser",
    });
    User.belongsToMany(models.Image, {
      as: "UserProfileImages",
      through: "UserProfileImage",
    });
    User.belongsToMany(models.Image, {
      as: "UserHeaderImages",
      through: "UserHeaderImage",
    });
    User.belongsToMany(models.Domain, {
      as: "DomainAdmins",
      through: "DomainAdmin",
    });
    User.belongsToMany(models.Community, {
      as: "CommunityAdmins",
      through: "CommunityAdmin",
    });
    User.belongsToMany(models.Community, {
      as: "CommunityPromoters",
      through: "CommunityPromoter",
    });
    User.belongsToMany(models.Group, {
      as: "GroupAdmins",
      through: "GroupAdmin",
    });
    User.belongsToMany(models.Group, {
      as: "GroupPromoters",
      through: "GroupPromoter",
    });
    User.belongsToMany(models.Organization, {
      as: "OrganizationAdmins",
      through: "OrganizationAdmin",
    });
    User.belongsToMany(models.Organization, {
      as: "OrganizationUsers",
      through: "OrganizationUser",
    });
    User.belongsToMany(models.Video, {
      as: "UserProfileVideos",
      through: "UserProfileVideo",
    });
    User.hasMany(models.Campaign);
  };

  User.defaultAttributesWithSocialMedia = [
    "id",
    "email",
    "description",
    "name",
    "facebook_id",
    "google_id",
    "github_id",
    "twitter_id",
    "default_locale",
    "legacy_passwords_disabled",
  ];

  User.defaultAttributesWithSocialMediaPublic = [
    "id",
    "description",
    "name",
    "facebook_id",
    "google_id",
    "github_id",
    "twitter_id",
    "legacy_passwords_disabled",
  ];

  User.defaultAttributesWithSocialMediaPublicAndEmail = [
    "id",
    "email",
    "description",
    "name",
    "facebook_id",
    "google_id",
    "github_id",
    "twitter_id",
    "legacy_passwords_disabled",
  ];

  attachIdentityMethods(User, sequelize);

  User.getUserWithAll = async (userId, done) => {
    try {
      const { Image, Endorsement, PointQuality } = sequelize.models;
      const [user, Endorsements, PointQualities] = await Promise.all([
        User.findByPk(userId, {
          attributes: [
            ...User.defaultAttributesWithSocialMediaPublic,
            "notifications_settings",
            "profile_data",
            "email",
            "default_locale",
          ],
          order: [
            [{ model: Image, as: "UserProfileImages" }, "created_at", "asc"],
            [{ model: Image, as: "UserHeaderImages" }, "created_at", "asc"],
          ],
          include: ["UserProfileImages", "UserHeaderImages"].map((as) => ({
            model: Image,
            as,
            attributes: ["id", "created_at", "formats"],
            required: false,
          })),
        }),
        Endorsement.findAll({
          where: { user_id: Number(userId) },
          attributes: ["id", "value", "post_id"],
        }),
        PointQuality.findAll({
          where: { user_id: Number(userId) },
          attributes: ["id", "value", "point_id"],
        }),
      ]);
      if (user)
        Object.assign(user.dataValues, { Endorsements, PointQualities });
      done(null, user);
    } catch (error) {
      done(error);
    }
  };

  User.prototype.simple = function () {
    return { id: this.id, name: this.name, email: this.email };
  };

  User.prototype.setLocale = function (i18n, domain, community, done) {
    const locale =
      this.default_locale || community?.default_locale || domain.default_locale;
    i18n.changeLanguage(locale, () => done());
  };

  User.prototype.setupProfileImage = function (body, done) {
    attachImage(
      sequelize.models.Image,
      body.uploadedProfileImageId,
      (image) => this.addUserProfileImage(image),
      done,
    );
  };

  User.prototype.setupHeaderImage = function (body, done) {
    attachImage(
      sequelize.models.Image,
      body.uploadedHeaderImageId,
      (image) => this.addUserHeaderImage(image),
      done,
    );
  };

  User.prototype.setupImages = function (body, done) {
    async.parallel<void, unknown>(
      [
        (next) => this.setupProfileImage(body, next),
        (next) => this.setupHeaderImage(body, next),
      ],
      (error) => done(error),
    );
  };

  User.prototype.createPasswordHash = function (password) {
    this.encrypted_password = bcrypt.hashSync(password, bcrypt.genSaltSync(10));
  };

  User.prototype.validatePassword = async function (password, done) {
    let verified = false;
    try {
      if (this.encrypted_password)
        verified = bcrypt.compareSync(password, this.encrypted_password);
      if (!verified && !this.legacy_passwords_disabled) {
        const user = await User.findByPk(this.id, {
          include: [sequelize.models.UserLegacyPassword],
        });
        verified =
          user?.UserLegacyPasswords?.some((legacy) =>
            bcrypt.compareSync(password, legacy.encrypted_password),
          ) ?? false;
      }
    } catch (error) {
      return done(error);
    }
    if (verified) done(null, this);
    else done(null, false, { message: "Incorrect password." });
  };

  return User;
}
