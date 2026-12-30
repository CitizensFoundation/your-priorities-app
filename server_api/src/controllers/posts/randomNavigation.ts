import type { Post } from "../../models/instances.js";
import models from "../../models/index.cjs";
import seededShuffle from "knuth-shuffle-seeded";
import { Op } from "sequelize";
import { postNavigationPageSize, type NavigationStatus } from "./navigation.js";

type PageFilter = { group_id: number | null; category_id?: number };

export const getRandomPostNavigationPage = async (
  statusFilter: NavigationStatus,
  where: PageFilter,
  pageOffset: number,
  randomSeed?: string,
) => {
  if (pageOffset < 0) {
    return [];
  }

  const PostsByStatus = models.Post.scope(statusFilter);
  const pageRows = await PostsByStatus.findAll({
    where,
    attributes: ["id"],
    order: [
      ["created_at", "DESC"],
      ["id", "DESC"],
    ],
    limit: postNavigationPageSize,
    offset: pageOffset,
  });

  return seededShuffle(pageRows, randomSeed);
};

export const getRandomPostNavigationInfo = async (
  currentPost: Pick<Post, "id" | "group_id" | "created_at">,
  statusFilter: NavigationStatus,
  categoryId?: number,
  randomSeed?: string,
) => {
  const PostsByStatus = models.Post.scope(statusFilter);
  const where: PageFilter = {
    group_id: currentPost.group_id,
  };

  if (categoryId !== undefined) {
    where.category_id = categoryId;
  }

  const totalPostsCount = await PostsByStatus.count({ where });
  const countBeforeCurrent = await PostsByStatus.count({
    where: {
      ...where,
      [Op.or]: [
        {
          created_at: {
            [Op.gt]: currentPost.created_at,
          },
        },
        {
          created_at: currentPost.created_at,
          id: {
            [Op.gt]: currentPost.id,
          },
        },
      ],
    },
  });
  const currentPageOffset =
    Math.floor(countBeforeCurrent / postNavigationPageSize) *
    postNavigationPageSize;
  const currentPageRows = await getRandomPostNavigationPage(
    statusFilter,
    where,
    currentPageOffset,
    randomSeed,
  );
  const currentPageIndex = currentPageRows.findIndex(
    (post) => post.id === currentPost.id,
  );

  if (currentPageIndex === -1) {
    return undefined;
  }

  let previousPostId =
    currentPageIndex > 0 ? currentPageRows[currentPageIndex - 1].id : undefined;
  let nextPostId =
    currentPageIndex < currentPageRows.length - 1
      ? currentPageRows[currentPageIndex + 1].id
      : undefined;

  if (!previousPostId && currentPageOffset > 0) {
    const previousPageRows = await getRandomPostNavigationPage(
      statusFilter,
      where,
      currentPageOffset - postNavigationPageSize,
      randomSeed,
    );
    previousPostId = previousPageRows[previousPageRows.length - 1]?.id;
  }

  if (
    !nextPostId &&
    currentPageOffset + postNavigationPageSize < totalPostsCount
  ) {
    const nextPageRows = await getRandomPostNavigationPage(
      statusFilter,
      where,
      currentPageOffset + postNavigationPageSize,
      randomSeed,
    );
    nextPostId = nextPageRows[0]?.id;
  }

  return {
    previousPostId,
    nextPostId,
    currentPostIndex: currentPageOffset + currentPageIndex + 1,
    totalPostsCount,
  };
};
