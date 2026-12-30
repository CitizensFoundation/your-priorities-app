import { completed } from "../../utils/callback.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import moment from "moment";
import { clientFields, type ApiHandler } from "../../httpTypes.js";
import { sendGroupOrError } from "./responses.js";

export class GroupSurveyController {
  static readonly get: ApiHandler = (req, res) => {
    models.Group.findOne({
      where: { id: req.params.groupId },
      order: [
        [{ model: models.Image, as: "GroupLogoImages" }, "created_at", "asc"],
        [{ model: models.Video, as: "GroupLogoVideos" }, "updated_at", "desc"],
        [
          { model: models.Video, as: "GroupLogoVideos" },
          { model: models.Image, as: "VideoImages" },
          "updated_at",
          "asc",
        ],
      ],
      attributes: ["id", "name", "configuration", "objectives"],
      include: [
        {
          model: models.Community,
          attributes: [
            "id",
            "theme_id",
            "name",
            "access",
            "google_analytics_code",
            "configuration",
            "only_admins_can_create_groups",
          ],
          include: [
            {
              model: models.Domain,
              attributes: ["id", "theme_id", "name"],
            },
          ],
        },
        {
          model: models.Image,
          as: "GroupLogoImages",
          attributes: models.Image.defaultAttributesPublic,
          required: false,
        },
        {
          model: models.Video,
          as: "GroupLogoVideos",
          attributes: ["id", "formats", "viewable", "public_meta"],
          required: false,
          include: [
            {
              model: models.Image,
              as: "VideoImages",
              attributes: ["formats", "updated_at"],
              required: false,
            },
          ],
        },
      ],
    })
      .then(function (group) {
        if (group) {
          log.info("Survey Group Viewed", {
            groupId: group.id,
            context: "view",
            userId: req.user ? req.user.id : -1,
          });
          res.send({ surveyGroup: group });
        } else {
          res.send({ error: "notFound" });
        }
      })
      .catch(function (error) {
        sendGroupOrError(res, null, "view survey", req.user, error);
      });
  };

  static readonly submit: ApiHandler = async (req, res) => {
    try {
      const group = await models.Group.findByPk(req.params.groupId, {
        attributes: ["id", "configuration"],
        rejectOnEmpty: true,
      });
      let userId = req.user?.id;
      if (!userId) {
        const email =
          "survey_group_" + group.id + "_user_anonymous@citizens.is";
        const [user] = await models.User.findOrCreate({
          where: { email },
          defaults: {
            email,
            name: "Anonymous Survey User",
            notifications_settings:
              models.AcNotification.anonymousNotificationSettings,
            status: "active",
            profile_data: { isAnonymousUser: true },
          },
        });
        userId = user.id;
      }
      await models.sequelize.transaction(async (transaction) => {
        const post = await models.Post.create(
          {
            name: "Survey Response -" + moment().format("DD/MM/YYYY hh:mm:ss"),
            description: "",
            group_id: group.id,
            cover_media_type: "none",
            user_id: userId,
            status: "blocked",
            counter_endorsements_up: 0,
            content_type: models.Post.CONTENT_SURVEY,
            ...clientFields(req),
            public_data: req.body.structuredAnswers
              ? { structuredAnswersJson: req.body.structuredAnswers }
              : {},
          },
          { transaction },
        );
        await completed((done) =>
          post.updateAllExternalCounters(
            req,
            "up",
            "counter_posts",
            done,
            transaction,
          ),
        );
      });
      res.sendStatus(200);
    } catch (error) {
      sendGroupOrError(res, null, "post survey", req.user, error);
    }
  };
}
