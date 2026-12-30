import { Op } from "sequelize";
import type { BackendSequelize, ColumnTypes } from "../../models/types.js";
import queue from "../workers/queue.cjs";

export default function defineAcCampaign(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const AcCampaign = sequelize.define(
    "AcCampaign",
    {
      data: DataTypes.JSONB,
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      ac_list_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    {
      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "ac_campaigns",
    },
  );

  AcCampaign.associate = (models) => {
    AcCampaign.belongsTo(models.AcList, { foreignKey: "ac_list_id" });
    AcCampaign.belongsTo(models.User, { foreignKey: "user_id" });
  };

  AcCampaign.updateCampaignAndUser = async ({ yc, yu, groupId }, key, done) => {
    try {
      await sequelize.transaction(async (transaction) => {
        const campaign = await AcCampaign.findByPk(yc, {
          transaction,
          lock: transaction.LOCK.UPDATE,
          rejectOnEmpty: true,
        });
        if (groupId !== undefined) {
          await sequelize.models.AcList.findOne({
            where: { id: campaign.ac_list_id, group_id: groupId },
            attributes: ["id"],
            transaction,
            rejectOnEmpty: true,
          });
        }
        const recipient = await sequelize.models.AcListUser.findOne({
          where: { id: yu, ac_list_id: campaign.ac_list_id },
          transaction,
          lock: transaction.LOCK.UPDATE,
          rejectOnEmpty: true,
        });
        campaign.data = {
          ...campaign.data,
          [key]: (campaign.data?.[key] ?? 0) + 1,
        };
        const counters = recipient.data ?? {
          openCount: 0,
          completeCount: 0,
          sentCount: 0,
        };
        recipient.data = { ...counters, [key]: (counters[key] ?? 0) + 1 };
        await campaign.save({ transaction });
        await recipient.save({ transaction });
      });
    } catch (error) {
      return done(error);
    }
    done();
  };

  AcCampaign.sendCampaign = async (campaignId, done) => {
    try {
      const campaign = await AcCampaign.findByPk(campaignId, {
        attributes: ["id", "ac_list_id", "user_id"],
        rejectOnEmpty: true,
      });
      const list = await sequelize.models.AcList.findByPk(campaign.ac_list_id, {
        attributes: ["group_id"],
        rejectOnEmpty: true,
      });
      const job = await sequelize.models.AcBackgroundJob.createJobAsync(
        {},
        {
          type: "send-campaign",
          campaignId: campaign.id,
          userId: campaign.user_id,
          groupId: list.group_id,
        },
      );
      queue.add(
        "process-marketing",
        { type: "send-campaign", jobId: job.id, campaignId },
        "medium",
      );
    } catch (error) {
      return done(error);
    }
    done();
  };

  AcCampaign.getSendStatus = (jobId, done, scope) => {
    sequelize.models.AcBackgroundJob.findOne({
      where: {
        id: jobId,
        ...(scope && {
          internal_data: {
            [Op.contains]: { type: "send-campaign", ...scope },
          },
        }),
      },
      attributes: ["id", "progress", "error", "data"],
    }).then(
      (job) => done(null, job),
      (error) => done(error),
    );
  };

  return AcCampaign;
}
