import type { Transaction } from "sequelize";
import type { Done, DbId } from "../models/methods.js";
import {
  contributors,
  refreshCommunity,
  refreshGroup,
  refreshPoint,
  refreshPost,
} from "./contentCounters.js";

// Maintain error-first callback signatures for existing maintenance scripts.
function adapt<T>(
  refresh: (id: DbId, transaction?: Transaction) => Promise<T>,
) {
  return (id: DbId, done: Done<T>, transaction?: Transaction) => {
    refresh(id, transaction).then((result) => done(null, result), done);
  };
}
function many(refresh: (id: DbId, transaction?: Transaction) => Promise<void>) {
  return (ids: DbId[], done: Done, transaction?: Transaction) => {
    async function run() {
      for (const id of new Set(ids)) await refresh(id, transaction);
    }
    run().then(() => done(), done);
  };
}
export const recountCommunity = adapt(refreshCommunity);
export const recountGroup = adapt(refreshGroup);
export const recountPost = adapt(refreshPost);
export const recountPoint = adapt(refreshPoint);
export const recountPosts = many(refreshPost);
export const recountPoints = many(refreshPoint);
export function countUsersInGroup(
  groupId: DbId,
  done: (err?: unknown, count?: number, ids?: number[]) => void,
  transaction?: Transaction,
) {
  contributors(groupId, transaction).then(
    (users) => done(null, users.length, users),
    done,
  );
}
