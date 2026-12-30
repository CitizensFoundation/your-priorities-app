import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import { userResponse } from "./details.js";
import { userError } from "./responses.js";

export class UserProfileController {
  static readonly update: ApiHandler = async (req, res) => {
    try {
      const user = await models.User.findByPk(req.params.id, {
        attributes: [
          ...models.User.defaultAttributesWithSocialMediaPublic,
          "created_at",
          "profile_data",
          "notifications_settings",
        ],
      });
      if (!user) return res.status(404).send({});
      user.name = req.body.name;
      user.set("email", req.body.email);
      user.description = req.body.description;
      user.notifications_settings = JSON.parse(req.body.notifications_settings);
      if (user.profile_data?.isAnonymousUser)
        user.profile_data = { ...user.profile_data, isAnonymousUser: false };
      await user.save();
      await completed((done) => user.setupImages(req.body, done));
      res.send(userResponse(user));
    } catch (error) {
      if (
        error instanceof Error &&
        error.name === "SequelizeUniqueConstraintError"
      )
        return res.send({ duplicateEmail: true, isError: true });
      userError(res, "update", error);
    }
  };

  // This route was explicitly disabled. The signed-in session has its own route.
  static readonly get: ApiHandler = (_req, res) => res.sendStatus(401);

  static readonly setLocale: ApiHandler = async (req, res) => {
    if (!req.isAuthenticated() || !req.user) return res.send("0");
    try {
      const user = await models.User.findByPk(req.user.id, {
        attributes: ["id", "default_locale"],
        rejectOnEmpty: true,
      });
      await user.update({ default_locale: req.body.locale });
      res.sendStatus(200);
    } catch (error) {
      userError(res, "setLocale", error);
    }
  };
}
