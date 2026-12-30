import { postOrderSql } from "../shared/postOrder.js";
import { QueryTypes } from "sequelize";
import type { Group, Post } from "../../models/instances.js";
import models from "../../models/index.cjs";
import {
  getPostNavigationStatusSql,
  type NavigationStatus,
} from "./navigation.js";

interface RankedPost {
  id: number;
  row_number: string;
  total_count: string;
}

export const getWindowPostNavigationInfo = async (
  group: Pick<Group, "id" | "configuration">,
  currentPost: Pick<Post, "id">,
  statusFilter: NavigationStatus,
  filter: string,
  categoryId?: number,
) => {
  const replacements: Record<string, number> = {
    groupId: group.id,
    postId: currentPost.id,
  };
  const whereClauses = [
    "p.group_id = :groupId",
    "p.deleted = false",
    "p.status = 'published'",
    getPostNavigationStatusSql(statusFilter),
  ];
  let sql;

  if (categoryId !== undefined) {
    whereClauses.push("p.category_id = :categoryId");
    replacements.categoryId = categoryId;
  }

  if (
    filter === "top" &&
    group.configuration &&
    group.configuration.customRatings != null &&
    group.configuration.customRatings.length > 0
  ) {
    replacements.customRatingsCount = group.configuration.customRatings.length;
    sql = `
      WITH ordered_candidates AS (
        SELECT
          p.id,
          CASE
            WHEN COUNT(r.id) > :customRatingsCount THEN COALESCE(AVG(r.value), 0)
            ELSE 0.0
          END AS rating_score,
          (p.counter_endorsements_up-p.counter_endorsements_down) AS endorsement_score
        FROM posts p
        LEFT JOIN ratings r ON r.post_id = p.id
        WHERE ${whereClauses.join(" AND ")}
        GROUP BY p.id, p.counter_endorsements_up, p.counter_endorsements_down
        ORDER BY endorsement_score DESC, p.id DESC
        LIMIT 1500
      ),
      ranked AS (
        SELECT
          id,
          ROW_NUMBER() OVER (ORDER BY rating_score DESC, endorsement_score DESC, id DESC) AS row_number,
          COUNT(*) OVER () AS total_count
        FROM ordered_candidates
      ),
      current_row AS (
        SELECT row_number FROM ranked WHERE id = :postId
      )
      SELECT ranked.id, ranked.row_number, ranked.total_count
      FROM ranked, current_row
      WHERE ranked.row_number BETWEEN current_row.row_number - 1 AND current_row.row_number + 1
      ORDER BY ranked.row_number ASC
    `;
  } else {
    sql = `
      WITH ranked AS (
        SELECT
          p.id,
          ROW_NUMBER() OVER (ORDER BY ${postOrderSql(filter, "p")}) AS row_number,
          COUNT(*) OVER () AS total_count
        FROM posts p
        WHERE ${whereClauses.join(" AND ")}
      ),
      current_row AS (
        SELECT row_number FROM ranked WHERE id = :postId
      )
      SELECT ranked.id, ranked.row_number, ranked.total_count
      FROM ranked, current_row
      WHERE ranked.row_number BETWEEN current_row.row_number - 1 AND current_row.row_number + 1
      ORDER BY ranked.row_number ASC
    `;
  }

  const rows = await models.sequelize.query<RankedPost>(sql, {
    replacements,
    type: QueryTypes.SELECT,
  });
  const currentRow = rows.find((row) => Number(row.id) === currentPost.id);

  if (!currentRow) {
    return undefined;
  }

  return {
    previousPostId: rows.find(
      (row) => Number(row.row_number) === Number(currentRow.row_number) - 1,
    )?.id,
    nextPostId: rows.find(
      (row) => Number(row.row_number) === Number(currentRow.row_number) + 1,
    )?.id,
    currentPostIndex: Number(currentRow.row_number),
    totalPostsCount: Number(currentRow.total_count),
  };
};
