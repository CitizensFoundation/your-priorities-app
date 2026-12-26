import models from "../../models/index.cjs";
import { action } from "../shared/action.js";
import { completed, resultOf } from "../../utils/callback.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import type { YpRequest } from "../../httpTypes.js";

async function changeRating(
  req: YpRequest,
  userId: number,
  index: number,
  value: number | null,
) {
  return models.sequelize.transaction(async (transaction) => {
    // The aggregate lives on the post. Hold that row even on the first rating.
    const post = await models.Post.findByPk(req.params.post_id, {
      attributes: ["id", "group_id", "public_data"],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!post) return null;
    const where = { post_id: post.id, type_index: index };
    const previous = await models.Rating.findOne({
      where: { ...where, user_id: userId },
      transaction,
    });
    if (value === null && !previous) return null;
    const rating =
      previous ??
      models.Rating.build({
        ...where,
        user_id: userId,
        ip_address: req.clientIp,
        user_agent: req.useragent?.source,
      });
    if (value === null) rating.deleted = true;
    else {
      rating.value = value;
      rating.data = getFingerprintDataFromBody(req.body, "rating");
    }
    await rating.save({ transaction });
    // Count only active rows. A prior rating of zero is still a vote.
    const count = await models.Rating.count({ where, transaction });
    const sum = count
      ? Number(await models.Rating.sum("value", { where, transaction }))
      : 0;
    const totals = { count, sum, averageRating: count ? sum / count : null };
    post.public_data = {
      ...post.public_data,
      ratings: { ...post.public_data?.ratings, [index]: totals },
    };
    await post.save({ transaction });
    return { rating, post };
  });
}

export class RatingController {
  static readonly save = action("Rating", "save", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const userId = req.user.id;
    const index = Number(req.params.type_index);
    const raw = req.body?.value;
    if (
      (typeof raw !== "number" && typeof raw !== "string") ||
      String(raw).trim() === "" ||
      !Number.isSafeInteger(Number(raw)) ||
      !Number.isSafeInteger(index) ||
      index < 0
    )
      return res.sendStatus(400);
    const result = await changeRating(req, userId, index, Number(raw));
    if (!result) return res.sendStatus(404);
    const { rating, post } = result;
    const groupId = post.group_id;
    const group =
      groupId &&
      (await models.Group.findByPk(groupId, {
        attributes: ["id", "community_id"],
        include: [{ model: models.Community, attributes: ["id", "domain_id"] }],
      }));
    await completed((done) =>
      models.AcActivity.createActivity(
        {
          type: "activity.post.rating.new",
          userId,
          domainId:
            group && group.Community
              ? group.Community.domain_id
              : req.ypDomain.id,
          groupId,
          ratingId: rating.id,
          postId: post.id,
          access: models.AcActivity.ACCESS_PRIVATE,
        },
        done,
      ),
    );
    if (groupId)
      await completed((done) =>
        models.Group.addUserToGroupIfNeeded(groupId, req, done),
      );
    res.send(result);
  });

  static readonly remove = action("Rating", "delete", async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    const index = Number(req.params.type_index);
    if (!Number.isSafeInteger(index) || index < 0) return res.sendStatus(400);
    const result = await changeRating(req, req.user.id, index, null);
    res.sendStatus(result ? 200 : 404);
  });

  static readonly translate = action(
    "Rating",
    "translate",
    async (req, res) => {
      const type = req.query.textType;
      if (typeof type !== "string" || !type.includes("customRatingName"))
        return res.sendStatus(401);
      const post = await models.Post.findByPk(req.params.post_id, {
        include: [{ model: models.Group, attributes: ["id", "configuration"] }],
        attributes: ["id", "name", "description", "public_data"],
      });
      if (!post) return res.sendStatus(404);
      const source = Object.assign(post, {
        custom_rating_index: req.params.custom_rating_index,
      });
      res.send(
        await resultOf((done) =>
          models.AcTranslationCache.getTranslation(req, source, done),
        ),
      );
    },
  );
}
