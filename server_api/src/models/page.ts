import type { BackendSequelize, ColumnTypes } from "./types.js";
import type { Page as PageInstance } from "./instances.js";
import type { Attributes } from "./attributes.js";
import type { Done } from "./methods.js";

export default function definePage(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const Page = sequelize.define(
    "Page",
    {
      title: { type: DataTypes.JSONB, allowNull: false },
      content: { type: DataTypes.JSONB, allowNull: false },
      weight: { type: DataTypes.INTEGER, defaultValue: 0 },
      published: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      legacy_page_id: DataTypes.INTEGER,
      legacy_new_domain_id: DataTypes.INTEGER,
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

      indexes: [
        {
          fields: ["community_id"],
          where: {
            deleted: false,
            published: true,
          },
        },
        {
          fields: ["group_id"],
          where: {
            deleted: false,
            published: true,
          },
        },
        {
          fields: ["domain_id"],
          where: {
            deleted: false,
            published: true,
          },
        },
        {
          name: "community_id_only_deleted",
          fields: ["community_id"],
          where: {
            deleted: false,
          },
        },
        {
          name: "group_id_only_deleted",
          fields: ["group_id"],
          where: {
            deleted: false,
          },
        },
        {
          name: "domain_id_only_deleted",
          fields: ["domain_id"],
          where: {
            deleted: false,
          },
        },
        {
          name: "pages_idx_domain_id_published_deleted",
          fields: ["domain_id", "published", "deleted"],
        },
        {
          name: "pages_idx_community_id_published_deleted",
          fields: ["community_id", "published", "deleted"],
        },
        {
          name: "pages_idx_group_id_published_deleted",
          fields: ["group_id", "published", "deleted"],
        },
      ],

      underscored: true,

      tableName: "pages",
    },
  );

  Page.associate = (models) => {
    Page.belongsTo(models.Domain, { foreignKey: "domain_id" });
    Page.belongsTo(models.Community, { foreignKey: "community_id" });
    Page.belongsTo(models.Group, { foreignKey: "group_id" });
    Page.belongsTo(models.User, { foreignKey: "user_id" });
  };

  Page.getPagesForAdmin = (_req, where, done) => {
    Page.findAll({ where, order: [["created_at", "asc"]] }).then(
      (pages) => done(null, pages),
      (error) => done(error),
    );
  };

  Page.newPage = (_req, options, done) => {
    Page.create({ title: {}, content: {}, ...options }).then(
      () => done(),
      (error) => done(error),
    );
  };

  const update = async (
    where: Partial<Attributes["Page"]>,
    mutate: (page: PageInstance) => Promise<unknown>,
    done: Done,
  ) => {
    try {
      const page = await Page.findOne({ where });
      if (!page) return done("Not found");
      await mutate(page);
    } catch (error) {
      return done(error);
    }
    done();
  };

  Page.updatePageWeight = (req, where, done) =>
    update(where, (page) => page.update({ weight: req.body.weight }), done);

  Page.updatePageLocale = (req, where, done) =>
    update(
      where,
      (page) => {
        const { locale, content, title } = req.body;
        page.content = { ...page.content, [locale]: content };
        page.title = { ...page.title, [locale]: title };
        return page.save({ fields: ["title", "content"] });
      },
      done,
    );

  Page.publishPage = (_req, where, done) =>
    update(where, (page) => page.update({ published: true }), done);
  Page.unPublishPage = (_req, where, done) =>
    update(where, (page) => page.update({ published: false }), done);
  Page.deletePage = (_req, where, done) =>
    update(where, (page) => page.update({ deleted: true }), done);

  Page.getPages = (_req, options, done) => {
    // Each level is ordered independently. Group pages always come first.
    const levels = ["group_id", "community_id", "domain_id"] as const;
    Promise.all(
      levels.map((key) =>
        options[key]
          ? Page.findAll({
              where: { [key]: options[key], published: true },
              order: [
                ["weight", "asc"],
                ["created_at", "asc"],
              ],
            })
          : [],
      ),
    ).then(
      (pages) => done(null, pages.flat()),
      (error) => done(error),
    );
  };

  return Page;
}
