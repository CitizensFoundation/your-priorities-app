import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { logoutFromSession } from "./logout.js";
import { userError } from "./responses.js";

export class UserRemovalController {
  static readonly remove: ApiHandler = async (req, res) => {
    if (!req.isAuthenticated() || !req.user) return res.sendStatus(401);
    try {
      const user = await models.User.findByPk(req.user.id);
      if (!user) return res.sendStatus(404);
      await user.update({
        deleted: true,
        email: user.email + "_deleted_" + Math.floor(Math.random() * 9000),
      });
      queue.add(
        "process-deletion",
        { type: "delete-user-content", userId: user.id },
        "critical",
      );
      await logoutFromSession(req, res);
      res.sendStatus(200);
    } catch (error) {
      userError(res, "delete_current_user", error);
    }
  };
  static readonly anonymize: ApiHandler = async (req, res) => {
    if (!req.isAuthenticated() || !req.user) return res.sendStatus(401);
    try {
      const user = await models.User.findByPk(req.user.id);
      if (!user) return res.sendStatus(404);
      try {
        await models.sequelize.transaction(async (transaction) => {
          await user.setUserProfileImages([], { transaction });
          await user.update(
            {
              email:
                user.email +
                "_anonymous_anonymized_" +
                Math.floor(Math.random() * 90000),
              name: "Anonymous",
              ssn: null,
              age_group: null,
              post_code: null,
              my_gender: null,
              description: null,
              facebook_id: null,
              facebook_profile: null,
              twitter_id: null,
              twitter_profile: null,
              google_id: null,
              google_profile: null,
              github_id: null,
              github_profile: null,
              counter_login: 0,
              buddy_icon_file_name: null,
              twitter_profile_image_url: null,
              interaction_profile: null,
              social_points: null,
              legacy_user_id: null,
              ignore_list: null,
              profile_data: { ...user.profile_data, isAnonymousUser: true },
            },
            { transaction },
          );
        });
        queue.add(
          "process-anonymization",
          { type: "anonymize-user-content", userId: user.id },
          "high",
        );
      } finally {
        await logoutFromSession(req, res);
      }
      res.sendStatus(200);
    } catch (error) {
      userError(res, "anonymize_current_user", error);
    }
  };
}
