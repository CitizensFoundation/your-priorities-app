import { getRandomPostNavigationInfo } from "./randomNavigation.js";
import { getWindowPostNavigationInfo } from "./windowNavigation.js";
import models from "../../models/index.cjs";
import { type ApiHandler } from "../../httpTypes.js";
import { isValidDbId } from "../../utils/is_valid_db_id.js";
import { sendPostOrError } from "./responses.js";
import {
  allowedPostNavigationFilters,
  allowedPostNavigationStatuses,
  officialStatusToPostNavigationStatus,
  defaultPostNavigationFilterForGroup,
  getPostNavigationCategoryId,
} from "./navigation.js";

export class PostNavigationController {
  static readonly get: ApiHandler = async function (req, res) {
    if (!isValidDbId(req.params.id)) {
      sendPostOrError(
        res,
        null,
        "navigation",
        req.user,
        "Invalid post id",
        404,
      );
      return;
    }

    try {
      const currentPost = await models.Post.findOne({
        where: {
          id: req.params.id,
          deleted: false,
          status: "published",
        },
        attributes: ["id", "group_id", "official_status", "created_at"],
        include: [
          {
            model: models.Group,
            required: true,
            attributes: ["id", "configuration"],
          },
        ],
      });

      if (!currentPost?.Group) {
        sendPostOrError(
          res,
          null,
          "navigation",
          req.user,
          "Post not found",
          404,
        );
        return;
      }

      const group = currentPost.Group;
      const requestedFilter = req.query.filter;
      const filter =
        typeof requestedFilter === "string" &&
        allowedPostNavigationFilters.indexOf(requestedFilter) > -1
          ? requestedFilter
          : defaultPostNavigationFilterForGroup(group);
      const defaultStatusFilter = officialStatusToPostNavigationStatus(
        currentPost.official_status,
      );
      const requestedStatus = req.query.status;
      const statusFilter =
        typeof requestedStatus === "string" &&
        allowedPostNavigationStatuses.indexOf(requestedStatus) > -1
          ? requestedStatus
          : defaultStatusFilter;
      const categoryId = getPostNavigationCategoryId(req.query.categoryId);
      const randomSeed =
        filter === "random"
          ? typeof req.query.randomSeed === "string" && req.query.randomSeed
            ? req.query.randomSeed
            : Math.random().toString()
          : undefined;

      if (!statusFilter) {
        sendPostOrError(
          res,
          null,
          "navigation",
          req.user,
          "Unsupported post status",
          404,
        );
        return;
      }

      const navigationInfo =
        filter === "random"
          ? await getRandomPostNavigationInfo(
              currentPost,
              statusFilter,
              categoryId,
              randomSeed,
            )
          : await getWindowPostNavigationInfo(
              group,
              currentPost,
              statusFilter,
              filter,
              categoryId,
            );

      if (!navigationInfo) {
        sendPostOrError(
          res,
          null,
          "navigation",
          req.user,
          "Post not found in navigation list",
          404,
        );
        return;
      }

      res.send({
        previousPostId: navigationInfo.previousPostId,
        nextPostId: navigationInfo.nextPostId,
        currentPostIndex: navigationInfo.currentPostIndex,
        totalPostsCount: navigationInfo.totalPostsCount,
        context: {
          groupId: currentPost.group_id,
          filter,
          statusFilter,
          categoryId,
          randomSeed,
        },
      });
    } catch (error) {
      sendPostOrError(res, null, "navigation", req.user, error, 500);
    }
  };
}
