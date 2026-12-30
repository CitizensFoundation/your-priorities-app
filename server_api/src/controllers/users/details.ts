import models from "../../models/index.cjs";
import type { DbId } from "../../models/methods.js";
import type { User } from "../../models/instances.js";

// Return a copy. Deleting a Sequelize accessor does not remove the value from
// the data that Express serializes.
export function userResponse(user: { toJSON(): Partial<User["dataValues"]> }) {
  const {
    encrypted_password,
    private_profile_data,
    reset_password_token,
    reset_password_expires,
    ...data
  } = user.toJSON();
  return data;
}

export async function getSessionUser(userId: DbId, withRegistration = false) {
  const [user, Endorsements, Ratings, PointQualities] = await Promise.all([
    models.User.findByPk(userId, {
      attributes: [
        ...models.User.defaultAttributesWithSocialMediaPublic,
        "notifications_settings",
        "profile_data",
        "email",
        "ssn",
        "default_locale",
        ...(withRegistration ? ["private_profile_data" as const] : []),
      ],
      order: [
        [{ model: models.Image, as: "UserProfileImages" }, "created_at", "asc"],
        [{ model: models.Image, as: "UserHeaderImages" }, "created_at", "asc"],
      ],
      include: (["UserProfileImages", "UserHeaderImages"] as const).map(
        (as) => ({
          model: models.Image,
          as,
          attributes: ["id", "created_at", "formats"] as const,
          required: false,
        }),
      ),
      rejectOnEmpty: true,
    }),
    models.Endorsement.findAll({
      where: { user_id: userId },
      attributes: ["id", "value", "post_id"],
      include: [{ model: models.Post, attributes: ["group_id"] }],
    }),
    models.Rating.findAll({
      where: { user_id: userId },
      attributes: ["id", "value", "post_id", "type_index"],
    }),
    models.PointQuality.findAll({
      where: { user_id: userId },
      attributes: ["id", "value", "point_id"],
    }),
  ]);
  return {
    ...userResponse(user),
    Endorsements,
    Ratings,
    PointQualities,
    ...(withRegistration && {
      hasRegistrationAnswers: !!user.private_profile_data?.registration_answers,
      ...(!user.email && { missingEmail: true }),
    }),
  };
}
