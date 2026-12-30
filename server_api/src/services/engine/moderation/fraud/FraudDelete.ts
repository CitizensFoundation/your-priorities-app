import type { Editable } from "../../../../models/queries.js";
import type { Transaction } from "sequelize";
import models from "../../../../models/index.cjs";
import type { Community, Group } from "../../../../models/instances.js";
import { completed } from "../../../../utils/callback.js";
import { withStableContent } from "../../../../utils/contentSelection.js";
import {
  lockRecountGroups,
  refreshCommunityGroups,
  verifyRecountGroups,
} from "../../../../utils/contentCounters.js";
import {
  recountPoints,
  recountPosts,
} from "../../../../utils/recount_utils.js";
import { validateMetadata } from "./action.js";
import { groupItems } from "./grouping.js";
import { fraudRows } from "./rows.js";
import { itemsToRemove, softDelete, recountRatings } from "./deletion.js";
import type { Action, FraudItem } from "./types.js";

export class FraudDelete {
  constructor(private readonly job: Action) {}

  getAllItemsExceptOne(items: FraudItem[]) {
    return itemsToRemove(
      items,
      this.job.collectionType === "ratings",
      this.job.type === "delete-one-item",
    );
  }
  protected getItemsById(ids: number[], transaction: Transaction) {
    return fraudRows(this.job.collectionType, this.job.communityId, {
      ids,
      transaction,
    });
  }
  protected destroyChunkItems(items: FraudItem[], transaction: Transaction) {
    return softDelete(this.job.collectionType, items, transaction);
  }

  private async lockSelection(items: FraudItem[], transaction: Transaction) {
    // Lock every ordinary sibling before writing the community audit log.
    // A transfer can change ownership while this query waits.
    const owners = new Set<number>();
    for (const item of items) {
      const group = item.Group ?? item.Post?.Group ?? item.Point?.Post?.Group;
      if (!group) throw new Error("Missing fraud selection group");
      owners.add(group.id);
    }
    const { communityId } = this.job;
    const groups = await lockRecountGroups(communityId, transaction, {
      owners,
      changed: new Error("Fraud selection has changed community"),
    });
    const community = await models.Community.findOne({
      where: { id: communityId },
      attributes: ["id", "data", "configuration"],
      transaction,
      lock: transaction.LOCK.NO_KEY_UPDATE,
    });
    if (!community) throw new Error("Community not found for fraud audit log");
    await verifyRecountGroups(communityId, groups, transaction);
    return { community, groups };
  }

  private async createAuditLog(
    requestedIdsToDelete: number[],
    deleted: FraudItem[],
    community: Editable<Community, "data">,
    transaction: Transaction,
  ) {
    const { communityId, userId } = this.job;
    const user = await models.User.findOne({
      where: { id: userId },
      attributes: ["name"],
      transaction,
    });
    const userName = user?.name || "Unknown";
    const date = new Date();
    const deleteData = {
      communityId,
      userId,
      requestedIdsToDelete,
      idsToDelete: deleted.map((item) => item.id),
    };
    const audit = await models.GeneralDataStore.create(
      { data: { date, userName, workPackage: this.job, deleteData } },
      { transaction },
    );
    community.data = {
      ...community.data,
      fraudDeletionsAuditLogs: [
        ...(community.data?.fraudDeletionsAuditLogs ?? []),
        { logId: audit.id, date, userName },
      ],
    };
    await community.save({ transaction });
    return audit.id;
  }

  private async recount(
    deleted: FraudItem[],
    community: Editable<Community, "id" | "configuration">,
    groups: Pick<Group, "id">[],
    transaction: Transaction,
  ) {
    const posts = new Set<number>(),
      points = new Set<number>();
    for (const item of deleted) {
      if (item.post_id != null) posts.add(item.post_id);
      if (item.point_id != null) points.add(item.point_id);
    }
    if (this.job.collectionType === "ratings")
      await recountRatings(deleted, transaction);
    if (posts.size)
      await completed((done) => recountPosts([...posts], done, transaction));
    if (points.size)
      await completed((done) => recountPoints([...points], done, transaction));
    await refreshCommunityGroups([{ community, groups }], transaction);
  }

  async deleteItems() {
    const { jobId } = this.job;
    await withStableContent(models, async (transaction) => {
      const job = await models.AcBackgroundJob.findOne({
        where: { id: jobId },
        transaction,
        lock: true,
      });
      if (!job) throw new Error("Fraud job not found");
      const ids = validateMetadata(this.job, job.internal_data);
      if (job.internal_data && "auditLogId" in job.internal_data) return;
      const items = await this.getItemsById(ids, transaction);
      const { community, groups } = await this.lockSelection(
        items,
        transaction,
      );
      const deleted = groupItems(items, this.job).flatMap((group) =>
        this.getAllItemsExceptOne(group.items),
      );
      for (let i = 0; i < deleted.length; i += 100)
        await this.destroyChunkItems(deleted.slice(i, i + 100), transaction);
      const auditLogId = await this.createAuditLog(
        ids,
        deleted,
        community,
        transaction,
      );
      await this.recount(deleted, community, groups, transaction);
      // Mark the action complete with the audit, so a retried job cannot delete a
      // second selection or append a second log after a committed transaction.
      await job.update(
        {
          internal_data: { ...job.internal_data, auditLogId },
          progress: 100,
          error: null,
        },
        { transaction },
      );
    });
  }
}
