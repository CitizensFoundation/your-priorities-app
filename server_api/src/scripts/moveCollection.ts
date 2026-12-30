import { Op, type Transaction } from "sequelize";
import {
  discussionLinks,
  selectCommunityGroups,
} from "../utils/contentSelection.js";
import type { Database } from "../models/types.js";
import { ContentChanged, withStableContent } from "./contentSelection.js";

type Destination = {
  group_id: { community_id: number; domain_id: number };
  community_id: { domain_id: number };
};

type LinkedRow = {
  id: number;
  group_id: number | null;
  post_id: number | null;
  point_id?: number | null;
};

type Owners = ReadonlyMap<number, number | null>;

// Update all rows with correct keys together. Only legacy keys that
// disagree with their discussion need a separate write per owning group.
function* batches(rows: LinkedRow[], posts: Owners, points?: Owners) {
  const byGroup = Map.groupBy(rows, (row) => {
    const owner =
      row.post_id !== null
        ? posts.get(row.post_id)
        : row.point_id != null
          ? points?.get(row.point_id)
          : row.group_id;
    if (owner === undefined) throw new ContentChanged();
    return owner === row.group_id ? undefined : owner;
  });
  for (const [group_id, members] of byGroup) {
    const ids = members.map(({ id }) => id);
    yield { group_id, members, where: { id: ids, deleted: false } };
  }
}

export async function moveCollection<K extends keyof Destination>(
  db: Database,
  source: K,
  id: number,
  moveParent: (transaction: Transaction) => Promise<Destination[K] | undefined>,
) {
  const { updateMovedFeeds } =
    await import("../services/engine/news_feeds/feedRanges.js");
  const { directCommunityContent } =
    await import("../services/engine/content/target.js");
  const points = db.Point.unscoped();
  const activities = db.AcActivity.unscoped();
  return withStableContent(db, async (transaction) => {
    const groups =
      source === "community_id"
        ? await selectCommunityGroups(db, id, transaction)
        : undefined;
    const groupIds = groups?.ids ?? [id];
    // A blocked reply can still carry a previous group's ID. Only
    // standalone news and events can establish ownership without a post.
    const standalone = [
      { post_id: null, group_id: groupIds },
      ...(groups ? [await directCommunityContent(id, transaction)] : []),
    ];
    const readPosts = () =>
      db.Post.unscoped().findAll({
        where: { deleted: false, group_id: groupIds },
        attributes: ["id", "group_id"],
        order: [["id", "asc"]],
        raw: true,
        transaction,
      });
    const postIds = (await readPosts()).map(({ id }) => id);
    const where = {
      deleted: false,
      [Op.or]: [{ post_id: postIds }, ...standalone],
    };
    // A move, removal or recount may already hold replies while waiting on
    // the collection. Lock them first in ID order, including hidden ones.
    const lock = {
      order: [["id", "asc"]],
      raw: true,
      lock: transaction.LOCK.NO_KEY_UPDATE,
      transaction,
    } as const;
    const locked = await points.findAll({
      ...lock,
      where,
      attributes: ["id", "group_id", "post_id"],
    });
    await groups?.lock();
    const target: Destination[keyof Destination] | undefined =
      await moveParent(transaction);
    if (!target) return;
    // A post can enter or leave while we wait. Recheck the exact set and
    // use each post's current owner, including moves between sibling groups.
    const posts = await readPosts();
    if (
      posts.length !== postIds.length ||
      posts.some((row, i) => row.id !== postIds[i]) ||
      locked.length !== (await points.count({ where, transaction }))
    )
      throw new ContentChanged();

    const location = groups ? { ...target, community_id: id } : target;
    const postGroups = new Map(posts.map((post) => [post.id, post.group_id]));
    const pointGroups = new Map<number, number | null>();
    for (const batch of batches(locked, postGroups)) {
      const { group_id, members, where } = batch;
      for (const row of members)
        pointGroups.set(
          row.id,
          group_id === undefined ? row.group_id : group_id,
        );
      await points.update(
        group_id === undefined ? location : { ...location, group_id },
        { where, transaction },
      );
    }

    // An explicit post takes precedence over a point link. Consult the
    // event's own collection keys only when neither link exists.
    const eventScope = [
      ...discussionLinks(postIds, [...pointGroups.keys()]),
      { point_id: null, [Op.or]: standalone },
    ];
    const events = await activities.findAll({
      ...lock,
      attributes: ["id", "group_id", "post_id", "point_id"],
      where: { deleted: false, [Op.or]: eventScope },
    });
    if (!events.length) return;
    const destinations = [target];
    const recovered: number[] = [];
    for (const { group_id, where } of batches(
      events,
      postGroups,
      pointGroups,
    )) {
      const destination =
        group_id === undefined ? location : { ...location, group_id };
      if (group_id !== undefined) {
        destinations.push(destination);
        for (const eventId of where.id) recovered.push(eventId);
      }
      await activities.update(destination, { where, transaction });
    }
    await updateMovedFeeds(
      source,
      events.map((row) => row.id),
      destinations,
      transaction,
      recovered,
    );
  });
}
