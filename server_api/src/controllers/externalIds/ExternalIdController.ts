import { literal, Op } from "sequelize";
import type { OrderItem } from "../../models/queries.js";
import type { Point } from "../../models/instances.js";
import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import { completed } from "../../utils/callback.js";
import { action } from "../shared/action.js";

async function authenticate(req: YpRequest) {
  const apiKey = req.get("X-API-KEY");
  if (!apiKey) return null;
  const user = await models.User.findOne({
    where: { private_profile_data: { apiKey } },
    attributes: ["id"],
  });
  if (!user) return null;
  try {
    await completed((done) => req.logIn(user, done));
    return user.id;
  } catch {
    return null;
  }
}

export class ExternalIdController {
  static readonly points = action("External ID", "points", async (req, res) => {
    const userId = await authenticate(req);
    if (!userId) return res.sendStatus(401);
    const communities = await models.Community.findAll({
      where: { configuration: { externalId: req.params.externalId } },
      attributes: ["id"],
    });
    for (const community of communities) {
      if (!(await community.hasCommunityAdmin(userId)))
        return res
          .status(401)
          .send("No admin access to community id:" + community.id);
    }
    if (!communities.length) return res.send({ count: 0, rows: [] });
    const { fromDate, toDate, postId, byHelpfulCount } = req.query;
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) return res.sendStatus(400);
    const dates = {
      ...(typeof fromDate === "string" && { [Op.gte]: new Date(fromDate) }),
      ...(typeof toDate === "string" && { [Op.lte]: new Date(toDate) }),
    };
    const order: OrderItem<Point> = byHelpfulCount
      ? [
          literal(
            '("Point"."counter_quality_up" - "Point"."counter_quality_down")',
          ),
          "desc",
        ]
      : ["created_at", "desc"];
    const points = await models.Point.findAndCountAll({
      order: [
        order,
        [
          models.User,
          { model: models.Image, as: "UserProfileImages" },
          "created_at",
          "asc",
        ],
        [{ model: models.Audio, as: "PointAudios" }, "updated_at", "desc"],
      ],
      limit: 100,
      offset,
      subQuery: false,
      distinct: true,
      where: fromDate || toDate ? { created_at: dates } : {},
      attributes: [
        "id",
        "name",
        "content",
        "user_id",
        "value",
        "counter_quality_up",
        "counter_quality_down",
        "embed_data",
        "language",
        "created_at",
        "public_data",
      ],
      include: [
        {
          model: models.User,
          attributes: [
            "id",
            "name",
            "facebook_id",
            "twitter_id",
            "google_id",
            "github_id",
            "private_profile_data",
          ],
          required: true,
          include: [
            {
              model: models.Image,
              as: "UserProfileImages",
              attributes: ["id", "formats"],
              required: false,
            },
          ],
        },
        {
          model: models.PointRevision,
          attributes: ["content", "value", "embed_data", "created_at"],
          required: false,
          order: [["created_at", "asc"]],
          separate: true,
        },
        {
          model: models.Audio,
          required: false,
          attributes: ["id", "formats", "updated_at", "listenable"],
          as: "PointAudios",
        },
        {
          model: models.Post,
          required: true,
          attributes: ["id", "group_id", "name"],
          where: typeof postId === "string" ? { id: postId } : {},
          include: [
            {
              model: models.Group,
              attributes: ["id", "name"],
              required: true,
              include: [
                {
                  model: models.Community,
                  attributes: ["id", "name"],
                  required: true,
                  where: { id: { [Op.in]: communities.map((c) => c.id) } },
                },
              ],
            },
          ],
        },
      ],
    });
    for (const point of points.rows) {
      const author = point.User;
      if (author?.private_profile_data)
        author.private_profile_data = {
          registration_answers:
            author.private_profile_data.registration_answers,
        };
    }
    await Promise.all([
      completed((done) => models.Point.setVideosForPoints(points.rows, done)),
      completed((done) =>
        models.Point.setOrganizationUsersForPoints(points.rows, done),
      ),
    ]);
    res.send(points);
  });
}
