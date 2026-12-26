import type { BackendSequelize, ColumnTypes } from "../../models/types.js";
export default function defineAcBackgroundJob(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const AcBackgroundJob = sequelize.define(
    "AcBackgroundJob",
    {
      progress: { type: DataTypes.INTEGER, allowNull: true },
      error: { type: DataTypes.TEXT, allowNull: true },
      data: { type: DataTypes.JSONB, allowNull: true },
      internal_data: { type: DataTypes.JSONB, allowNull: true },
    },
    {
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      underscored: true,

      tableName: "ac_background_jobs",
    },
  );

  AcBackgroundJob.createJob = (data, internalData, done) => {
    AcBackgroundJob.createJobAsync(data, internalData).then(
      (job) => done(null, job.id),
      (error) => done(error),
    );
  };

  AcBackgroundJob.createJobAsync = (data, internal_data) =>
    AcBackgroundJob.create({ progress: 5, data, internal_data });

  AcBackgroundJob.updateProgress = (jobId, progress, done) => {
    AcBackgroundJob.updateProgressAsync(jobId, progress).then(
      () => done(),
      (error) => done(error),
    );
  };

  AcBackgroundJob.updateProgressAsync = (jobId, progress) =>
    AcBackgroundJob.update({ progress }, { where: { id: jobId } });

  AcBackgroundJob.updateDataAsync = (jobId, data) =>
    AcBackgroundJob.update({ data }, { where: { id: jobId } });

  AcBackgroundJob.updateErrorAsync = (jobId, error) =>
    AcBackgroundJob.update({ error }, { where: { id: jobId } });

  AcBackgroundJob.destroyJobAsync = (jobId) =>
    AcBackgroundJob.destroy({ where: { id: jobId } });

  return AcBackgroundJob;
}
