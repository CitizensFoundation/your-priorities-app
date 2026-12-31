import { clientFields, type YpRequest } from "../../httpTypes.js";
import { refreshRating } from "../../utils/contentCounters.js";
import models from "../../models/index.cjs";
import { action } from "../shared/action.js";
import { updateContributorMembership } from "../shared/contributionMembership.js";
import { completed, resultOf } from "../../utils/callback.js";
import { getFingerprintDataFromBody } from "../../utils/fingerprint_data.js";
import { lockContributionGroup } from "../../utils/savePostContribution.js";

async function changeRating(
  req: YpRequest,
  userId: number,
  index: number,
  value: number | null,
) {
  const groupId = req.authorizedVoteGroupId;
  if (!groupId) return null;
  return models.sequelize.transaction(async (transaction) => {
    // The rating index belongs to the group that authorized this request.
    // A move while waiting for the aggregate lock invalidates that selection.
    const post = await models.Post.findOne({
      where: { id: req.params.post_id, group_id: groupId },
      attributes: ["id", "group_id", "user_id", "public_data"],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!post) return null;
    const destination = await lockContributionGroup(
      models,
      req,
      transaction,
      groupId,
      {
        type: "vote",
        author: post.user_id,
      },
    );
    if (!destination) return null;
    const where = { post_id: post.id, type_index: index };
    const previous = await models.Rating.findOne({
      where: { ...where, user_id: userId },
      transaction,
    });
    let rating = previous;
    if (value === null) {
      if (!rating) return null;
      rating.deleted = true;
    } else {
      const fields = {
        value,
        data: getFingerprintDataFromBody(req.body, "rating"),
      };
      rating = rating
        ? rating.set(fields)
        : models.Rating.build({
            ...where,
            user_id: userId,
            ...fields,
            ...clientFields(req),
          });
    }
    await rating.save({ transaction });
    await refreshRating(post, index, transaction);
    const { user_id, ...summary } = post.toJSON();
    return { rating, post: summary, groupId, domainId: destination.domainId };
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
    const { rating, post, groupId, domainId } = result;
    await completed((done) =>
      models.AcActivity.createActivity(
        {
          type: "activity.post.rating.new",
          userId,
          domainId: domainId ?? req.ypDomain.id,
          groupId,
          ratingId: rating.id,
          postId: post.id,
          access: models.AcActivity.ACCESS_PRIVATE,
        },
        done,
      ),
    );
    await updateContributorMembership(req, groupId, post.id);
    res.send({ rating, post });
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
