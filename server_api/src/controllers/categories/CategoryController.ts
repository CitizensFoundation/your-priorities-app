import models from "../../models/index.cjs";
import { completed, resultOf } from "../../utils/callback.js";
import { action } from "../shared/action.js";

const countPosts = (category_id: string) =>
  models.Post.count({ where: { category_id } });
const icon = { association: "CategoryIconImages" as const, required: false };

export class CategoryController {
  static readonly get = action("Category", "view", async (req, res) => {
    const category = await models.Category.findByPk(req.params.id, {
      include: [
        {
          model: models.Group,
          attributes: models.Group.defaultAttributesPublic,
        },
        icon,
        { model: models.Image, as: "CategoryHeaderImages", required: false },
      ],
    });
    if (!category) return res.sendStatus(404);
    res.send(category);
  });

  static readonly translate = action(
    "Category",
    "translate",
    async (req, res) => {
      if (
        typeof req.query.textType !== "string" ||
        !req.query.textType.includes("category")
      )
        return res.sendStatus(401);
      const category = await models.Category.findByPk(req.params.id, {
        attributes: ["id", "name"],
      });
      if (!category) return res.sendStatus(404);
      res.send(
        await resultOf((done) =>
          models.AcTranslationCache.getTranslation(req, category, done),
        ),
      );
    },
  );

  static readonly create = action("Category", "create", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const userId = req.user.id;
    const groupId = Number(req.params.groupId);
    const group = await models.Group.findByPk(groupId, {
      attributes: ["id", "community_id"],
      include: [{ model: models.Community, attributes: ["id", "domain_id"] }],
    });
    if (!group) return res.sendStatus(404);
    const category = await models.Category.create({
      name: req.body.name,
      description: req.body.description,
      group_id: groupId,
    });
    await completed((done) =>
      models.AcActivity.createActivity(
        {
          type: "activity.category.created",
          userId,
          groupId,
          domainId: group.Community?.domain_id ?? req.ypDomain.id,
          object: { categoryId: category.id },
        },
        done,
      ),
    );
    await completed((done) => category.setupImages(req.body, done));
    res.send(category);
  });

  static readonly update = action("Category", "update", async (req, res) => {
    const category = await models.Category.findByPk(req.params.id);
    if (!category) return res.sendStatus(404);
    await category.update({
      name: req.body.name,
      description: req.body.description,
    });
    await completed((done) => category.setupImages(req.body, done));
    res.send(
      await models.Category.findByPk(category.id, {
        rejectOnEmpty: true,
        order: [
          [
            models.Category.associations.CategoryIconImages,
            "updated_at",
            "asc",
          ],
        ],
        include: [
          {
            ...icon,
            attributes: { exclude: ["ip_address", "user_agent"] },
          },
        ],
      }),
    );
  });

  static readonly remove = action("Category", "delete", async (req, res) => {
    if (await countPosts(req.params.id)) return res.sendStatus(401);
    const category = await models.Category.findByPk(req.params.id);
    if (!category) return res.sendStatus(404);
    await category.update({ deleted: true });
    res.sendStatus(200);
  });

  static readonly count = action("Category", "count", async (req, res) => {
    res.send({ count: await countPosts(req.params.id) });
  });
}
