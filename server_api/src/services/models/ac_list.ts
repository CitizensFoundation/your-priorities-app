import type { BackendSequelize, ColumnTypes } from "../../models/types.js";
export default function defineAcList(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const AcList = sequelize.define(
    "AcList",
    {
      data: DataTypes.JSONB,
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      group_id: { type: DataTypes.INTEGER, allowNull: true },
      community_id: { type: DataTypes.INTEGER, allowNull: true },
      post_id: { type: DataTypes.INTEGER, allowNull: true },
    },
    {
      underscored: true,

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      tableName: "ac_lists",
    },
  );

  AcList.associate = (models) => {
    AcList.belongsTo(models.Post, { foreignKey: "post_id" });
    AcList.belongsTo(models.Community, { foreignKey: "community_id" });
    AcList.belongsTo(models.Group, { foreignKey: "group_id" });
    AcList.belongsTo(models.User, { foreignKey: "user_id" });
  };

  AcList.getList = (groupId, done) => {
    AcList.findOrCreate({ where: { group_id: Number(groupId) } }).then(
      (list) => done(null, list),
      (error) => done(error),
    );
  };

  AcList.addListUsers = async (listId, body, done) => {
    try {
      await sequelize.transaction(async (transaction) => {
        for (const entry of body.listUsersEntries) {
          // The legacy import queries an sms column.
          // The standard schema does not. Let the database error roll back
          // the entire import rather than silently creating unaddressed rows.
          const where = { ac_list_id: Number(listId), sms: entry.sms };
          await sequelize.models.AcListUser.findOrCreate({
            where,
            defaults: {
              ac_list_id: Number(listId),
              data: { openCount: 0, sentCount: 0, completeCount: 0 },
            },
            transaction,
          });
        }
      });
    } catch (error) {
      return done(error);
    }
    done();
  };

  return AcList;
}
