import type { BackendSequelize, ColumnTypes } from "../../models/types.js";
import { saveApprovalDelivery } from "../engine/notifications/approvalDispatch.js";
import log from "../../utils/loggerTs.js";

import queue from "../workers/queue.cjs";

function notificationPriority(lastLogin?: Date | null) {
  const cutoff = Date.now() - 5 * 24 * 60 * 60 * 1000;
  return lastLogin && lastLogin.getTime() > cutoff ? "medium" : "low";
}

export default function defineAcNotification(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const AcNotification = sequelize.define(
    "AcNotification",
    {
      priority: { type: DataTypes.INTEGER, allowNull: false },
      type: { type: DataTypes.STRING, allowNull: false },
      status: {
        type: DataTypes.STRING,
        allowNull: false,
        defaultValue: "active",
      },
      sent_email: { type: DataTypes.INTEGER },
      sent_push: { type: DataTypes.INTEGER },
      processed_at: DataTypes.DATE,
      user_interaction_profile: DataTypes.JSONB,
      from_notification_setting: DataTypes.STRING,
      viewed: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
    },
    {
      defaultScope: {
        where: {
          deleted: false,
        },
      },

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      indexes: [
        {
          name: "notification_by_type_and_user_id",
          fields: ["type", "user_id"],
        },
        {
          name: "notification_user_id_deleted_viewed",
          fields: ["user_id", "deleted", "viewed"],
        },
        {
          name: "ac_notifications_idx_user_id_type_deleted_created_at",
          fields: ["user_id", "type", "deleted", "created_at"],
        },
        {
          fields: ["user_interaction_profile"],
          using: "gin",
          operator: "jsonb_path_ops",
        },
        {
          name: "ac_notifications_idx_deleted_id",
          fields: ["deleted", "id"],
        },
      ],

      // Add following index manually for high throughput sites
      // CREATE INDEX notification_activit_idx_ac_id ON notification_activities (ac_notification_id);

      underscored: true,

      tableName: "ac_notifications",
    },
  );

  AcNotification.associate = (models) => {
    AcNotification.belongsToMany(models.AcActivity, {
      as: "AcActivities",
      through: "notification_activities",
    });
    AcNotification.belongsToMany(models.AcDelayedNotification, {
      as: "AcDelayedNotifications",
      through: "delayed_notifications",
    });
    AcNotification.belongsTo(models.User, { foreignKey: "user_id" });
  };

  AcNotification.METHOD_MUTED = 0;
  AcNotification.METHOD_BROWSER = 1;
  AcNotification.METHOD_EMAIL = 2;
  AcNotification.METHOD_PUSH = 3;
  AcNotification.METHOD_SMS = 4;

  AcNotification.FREQUENCY_AS_IT_HAPPENS = 0;
  AcNotification.FREQUENCY_HOURLY = 1;
  AcNotification.FREQUENCY_DAILY = 2;
  AcNotification.FREQUENCY_WEEKLY = 3;
  AcNotification.FREQUENCY_BI_WEEKLY = 4;
  AcNotification.FREQUENCY_MONTHLY = 5;

  AcNotification.defaultNotificationSettings = {
    my_posts: {
      method: 2,
      frequency: 0,
    },
    my_posts_endorsements: {
      method: 2,
      frequency: 2,
    },
    my_points: {
      method: 2,
      frequency: 1,
    },
    my_points_endorsements: {
      method: 2,
      frequency: 2,
    },
    all_community: {
      method: 0,
      frequency: 3,
    },
    all_group: {
      method: 0,
      frequency: 3,
    },
    newsletter: {
      method: 2,
      frequency: 4,
    },
  };

  AcNotification.anonymousNotificationSettings = {
    my_posts: {
      method: 1,
      frequency: 2,
    },
    my_posts_endorsements: {
      method: 1,
      frequency: 2,
    },
    my_points: {
      method: 1,
      frequency: 2,
    },
    my_points_endorsements: {
      method: 1,
      frequency: 2,
    },
    all_community: {
      method: 0,
      frequency: 3,
    },
    all_group: {
      method: 0,
      frequency: 3,
    },
    newsletter: {
      method: 1,
      frequency: 4,
    },
  };

  AcNotification.ENDORSEMENT_GROUPING_TTL = 6 * 60 * 60 * 1000; // milliseconds

  AcNotification.processNotification = (
    notification,
    user,
    _activity,
    callback,
  ) => {
    const queuePriority = notificationPriority(user.last_login_at);

    queue.add(
      "process-notification-delivery",
      { id: notification.id },
      queuePriority,
    );

    // Disabled for now
    //queue.add('process-notification-news-feed', { id: notification.id }, queuePriority);

    // Its being updated and is not new
    if (callback) {
      notification.viewed = false;
      notification.changed("updated_at", true);
      notification.save().then(
        () => callback(),
        (error) => callback(error),
      );
    }
  };

  AcNotification.createReportNotifications = async (_user, activity, done) => {
    try {
      const { User, AcActivity, Group, Community, Post, Point } =
        sequelize.models;
      const attributes = [
        ...User.defaultAttributesWithSocialMediaPublicAndEmail,
        "created_at",
        "last_login_at",
      ] as const;
      const record = await AcActivity.findByPk(activity.id, {
        include: [
          {
            model: Community,
            required: true,
            include: [
              {
                model: User,
                attributes,
                as: "CommunityAdmins",
                required: false,
              },
            ],
          },
          {
            model: Group,
            required: true,
            include: [
              { model: User, attributes, as: "GroupAdmins", required: false },
            ],
          },
          { model: Post, required: false },
          { model: Point, required: false },
        ],
      });
      if (!record?.Community || !record.Group)
        return done("Activity not found");
      const seen = new Set<string | null>();
      const admins = [
        ...(record.Community.CommunityAdmins ?? []),
        ...(record.Group.GroupAdmins ?? []),
      ];
      for (const admin of admins) {
        if (seen.has(admin.email)) continue;
        seen.add(admin.email);
        const notification = await AcNotification.create({
          type: "notification.report.content",
          priority: 100,
          status: "active",
          from_notification_setting: "reportContent",
          user_id: admin.id,
        });
        await notification.addAcActivity(activity);
        queue.add(
          "process-notification-delivery",
          { id: notification.id },
          "high",
        );
        log.info("Notification Created", {
          notificationId: notification.id,
          userId: admin.id,
        });
      }
    } catch (error) {
      return done(error);
    }
    done();
  };

  AcNotification.createNotificationFromActivity = async (
    user,
    activity,
    type,
    setting,
    priority,
    done,
    transaction,
  ) => {
    const recipient =
      typeof user === "object" ? (user ?? { id: null }) : { id: Number(user) };
    try {
      const notification = await AcNotification.create(
        {
          type,
          priority,
          status: "active",
          from_notification_setting: setting,
          user_id: recipient.id,
        },
        { transaction },
      );
      await notification.addAcActivity(activity, { transaction });
      const deliver = () => {
        AcNotification.processNotification(notification, recipient, activity);
        log.info("Notification Created", {
          notificationId: notification.id,
          userId: recipient.id,
        });
      };
      if (transaction && type === "notification.post.new")
        await saveApprovalDelivery(
          sequelize.models,
          activity.id,
          notification.id,
          notificationPriority(recipient.last_login_at),
          transaction,
        );
      else if (transaction) transaction.afterCommit(deliver);
      else deliver();
    } catch (error) {
      log.error("Notification Creation Error", {
        err: error,
        user: recipient.id,
      });
      return done(error);
    }
    done();
  };

  return AcNotification;
}
