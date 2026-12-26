import type { Group } from "../../models/instances.js";
import type { Done } from "../../models/methods.js";
import models from "../../models/index.cjs";
import _ from "lodash";

export const addVideosToGroup = (group: Group, done: Done) => {
  models.Video.findAll({
    attributes: ["id", "formats", "viewable", "created_at", "public_meta"],
    include: [
      {
        model: models.Image,
        as: "VideoImages",
        attributes: ["formats", "created_at"],
        required: false,
      },
      {
        model: models.Group,
        where: {
          id: group.id,
        },
        as: "GroupLogoVideos",
        required: true,
        attributes: ["id"],
      },
    ],
    order: [[{ model: models.Image, as: "VideoImages" }, "created_at", "asc"]],
  })
    .then((videos) => {
      Object.assign(group.dataValues, {
        GroupLogoVideos: _.orderBy(videos, ["created_at"], ["desc"]),
      });
      done();
    })
    .catch((error) => {
      done(error);
    });
};
