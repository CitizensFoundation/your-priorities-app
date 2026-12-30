import type { Transaction } from "sequelize";
import type { Selected } from "../../models/queries.js";
import type { Community } from "../../models/instances.js";
import type { DbId, Done } from "../../models/methods.js";
import type { ActivityOptions } from "../../services/models/activityTypes.js";
import models from "../../models/index.cjs";
import { completed } from "../callback.js";

export interface CopyOptions {
  copyGroups?: boolean;
  copyOneGroupId?: DbId;
  copyPosts?: boolean;
  copyPoints?: boolean;
  deepCopyLinks?: boolean;
  setInGroupFolderId?: DbId;
  toCategoryId?: DbId;
  skipUsers?: boolean;
  skipActivities?: boolean;
  skipEndorsementQualitiesAndRatings?: boolean;
  resetEndorsementCounters?: boolean;
  recountGroupPosts?: boolean;
  createCopyActivities?: boolean;
}
export type CommunityCopy = Selected<Community, undefined> & {
  groupMapping: Map<number, number>;
};
export type LinkFrom = Pick<Community, "id" | "name">;

export interface CopyContext {
  transaction: Transaction;
  options: CopyOptions;
  domainId: number;
  communities: Map<number, CommunityCopy>;
}
export interface Destination {
  group_id: number;
  community_id: number;
  domain_id: number;
}
export type PostDestination = Destination & { post_id: number };

// Associations and Sequelize's generated aliases (such as PostId) must
// never overwrite a foreign key that was just mapped to its new parent.
export function fields<T extends { id: number }>(
  source: T,
): Omit<T, "id" | Capitalize<string>> {
  const row = { ...source };
  for (const key of Object.keys(row))
    if (key === "id" || /^[A-Z]/.test(key)) Reflect.deleteProperty(row, key);
  return row;
}

export function ids(rows: { id: number }[]) {
  return rows.map(({ id }) => id);
}

export function media<K extends string>(association: K) {
  return {
    association,
    attributes: ["id"] as const,
    through: { attributes: [] },
    required: false,
  };
}
export function notify(
  ctx: CopyContext,
  destination: PostDestination,
  event: ActivityOptions,
) {
  if (!ctx.options.createCopyActivities) return;
  const { domain_id, community_id, group_id, post_id } = destination;
  ctx.transaction.afterCommit(() =>
    completed((done) =>
      models.AcActivity.createActivity(
        {
          ...event,
          domainId: domain_id,
          communityId: community_id,
          groupId: group_id,
          postId: post_id,
          access: models.AcActivity.ACCESS_PRIVATE,
        },
        done,
      ),
    ),
  );
}

// Keep the error-first interface of the maintenance scripts while the
// application and agents can await the same transaction directly.
export function withCallback<T>(operation: Promise<T>, done?: Done<T>) {
  if (done) operation.then((result) => done(null, result), done);
  return operation;
}
