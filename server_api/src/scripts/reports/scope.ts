import type { IncludeOptions } from "sequelize";
import type { Database } from "../../models/types.js";
export type Scope = { communityId: number } | { groupId: number };

// Require every link, including the topmost parent. A where on a grandparent
// by itself leaves Sequelize's intervening outer joins in place.
export function inGroup(db: Database, scope: Scope): IncludeOptions {
  return {
    model: db.Group,
    attributes: [],
    required: true,
    ...("groupId" in scope
      ? { where: { id: scope.groupId } }
      : {
          include: [
            {
              model: db.Community,
              attributes: [],
              required: true,
              where: { id: scope.communityId },
            },
          ],
        }),
  };
}
export function inPost(db: Database, scope: Scope): IncludeOptions {
  return {
    model: db.Post,
    attributes: [],
    required: true,
    include: [inGroup(db, scope)],
  };
}
export function inPoint(db: Database, scope: Scope): IncludeOptions {
  return {
    model: db.Point,
    attributes: [],
    required: true,
    include: [inPost(db, scope)],
  };
}
