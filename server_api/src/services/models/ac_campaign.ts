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

  AcCampaign.updateCampaignAndUser = async ({ yc, yu }, key, done) => {
    try {
      const [campaign, recipient] = await Promise.all([
        AcCampaign.findByPk(yc),
        sequelize.models.AcListUser.findByPk(yu),
      ]);
      if (!campaign) return done("Tracking campaign not found");
      if (!recipient) return done("Tracking list user not found");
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
      await Promise.all([campaign.save(), recipient.save()]);
    } catch (error) {
      return done(error);
    }
    done();
  };

  AcCampaign.sendCampaign = (campaignId, done) => {
    sequelize.models.AcBackgroundJob.createJob({}, {}, (error, jobId) => {
      if (error || !jobId)
        return done(error ?? new Error("Missing campaign job id"));
      queue.add(
        "process-marketing",
        { type: "send-campaign", jobId, campaignId },
        "medium",
      );
      done();
    });
  };

  AcCampaign.getSendStatus = (jobId, done) => {
    sequelize.models.AcBackgroundJob.findByPk(jobId, {
      attributes: ["id", "progress", "error", "data"],
    }).then(
      (job) => done(null, job),
      (error) => done(error),
    );
  };

  return AcCampaign;
}
