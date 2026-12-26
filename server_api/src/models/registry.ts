import { DataTypes, type Sequelize } from "sequelize";
import defineAudio from "./audio.cjs";
import defineBulkStatusUpdate from "./bulk_status_update.cjs";
import defineCampaign from "./campaign.cjs";
import defineCategory from "./category.cjs";
import defineCommunity from "./community.cjs";
import defineDomain from "./domain.cjs";
import defineEndorsement from "./endorsement.cjs";
import defineGeneralDataStore from "./general_data_store.cjs";
import defineGroup from "./group.cjs";
import defineImage from "./image.cjs";
import defineInvite from "./invite.cjs";
import defineIsoCountry from "./iso_country.cjs";
import defineOrganization from "./organization.cjs";
import definePage from "./page.cjs";
import definePoint from "./point.cjs";
import definePointQuality from "./point_quality.cjs";
import definePointRevision from "./point_revision.cjs";
import definePost from "./post.cjs";
import definePostRevision from "./post_revision.cjs";
import definePostStatusChange from "./post_status_change.cjs";
import definePromotion from "./promotion.cjs";
import defineRating from "./rating.cjs";
import defineRelationship from "./relationship.cjs";
import defineRequestToJoin from "./request_to_join.cjs";
import defineUser from "./user.cjs";
import defineUserLegacyPassword from "./user_legacy_password.cjs";
import defineVideo from "./video.cjs";
import defineAcActivity from "../services/models/ac_activity.cjs";
import defineAcBackgroundJob from "../services/models/ac_background_job.cjs";
import defineAcCampaign from "../services/models/ac_campaign.cjs";
import defineAcClientActivity from "../services/models/ac_client_activity.cjs";
import defineAcDelayedNotification from "../services/models/ac_delayed_notification.cjs";
import defineAcFollowing from "../services/models/ac_following.cjs";
import defineAcList from "../services/models/ac_list.cjs";
import defineAcListUser from "../services/models/ac_list_users.cjs";
import defineAcMute from "../services/models/ac_mute.cjs";
import defineAcNewsFeedItem from "../services/models/ac_news_feed_item.cjs";
import defineAcNewsFeedProcessedRange from "../services/models/ac_news_feed_processed_range.cjs";
import defineAcNotification from "../services/models/ac_notification.cjs";
import defineAcTranslationCache from "../services/models/ac_translation_cache.cjs";
import defineAcWatching from "../services/models/ac_watching.cjs";

/**
 * Define every table before wiring associations, in the original load order.
 * Creating a registry does not connect, sync, or run migrations.
 */
export function registerModels(sequelize: Sequelize) {
  const models = {
    Audio: defineAudio(sequelize, DataTypes),
    BulkStatusUpdate: defineBulkStatusUpdate(sequelize, DataTypes),
    Campaign: defineCampaign(sequelize, DataTypes),
    Category: defineCategory(sequelize, DataTypes),
    Community: defineCommunity(sequelize, DataTypes),
    Domain: defineDomain(sequelize, DataTypes),
    Endorsement: defineEndorsement(sequelize, DataTypes),
    GeneralDataStore: defineGeneralDataStore(sequelize, DataTypes),
    Group: defineGroup(sequelize, DataTypes),
    Image: defineImage(sequelize, DataTypes),
    Invite: defineInvite(sequelize, DataTypes),
    IsoCountry: defineIsoCountry(sequelize, DataTypes),
    Organization: defineOrganization(sequelize, DataTypes),
    Page: definePage(sequelize, DataTypes),
    Point: definePoint(sequelize, DataTypes),
    PointQuality: definePointQuality(sequelize, DataTypes),
    PointRevision: definePointRevision(sequelize, DataTypes),
    Post: definePost(sequelize, DataTypes),
    PostRevision: definePostRevision(sequelize, DataTypes),
    PostStatusChange: definePostStatusChange(sequelize, DataTypes),
    Promotion: definePromotion(sequelize, DataTypes),
    Rating: defineRating(sequelize, DataTypes),
    Relationship: defineRelationship(sequelize, DataTypes),
    RequestToJoin: defineRequestToJoin(sequelize, DataTypes),
    User: defineUser(sequelize, DataTypes),
    UserLegacyPassword: defineUserLegacyPassword(sequelize, DataTypes),
    Video: defineVideo(sequelize, DataTypes),
    AcActivity: defineAcActivity(sequelize, DataTypes),
    AcBackgroundJob: defineAcBackgroundJob(sequelize, DataTypes),
    AcCampaign: defineAcCampaign(sequelize, DataTypes),
    AcClientActivity: defineAcClientActivity(sequelize, DataTypes),
    AcDelayedNotification: defineAcDelayedNotification(sequelize, DataTypes),
    AcFollowing: defineAcFollowing(sequelize, DataTypes),
    AcList: defineAcList(sequelize, DataTypes),
    AcListUser: defineAcListUser(sequelize, DataTypes),
    AcMute: defineAcMute(sequelize, DataTypes),
    AcNewsFeedItem: defineAcNewsFeedItem(sequelize, DataTypes),
    AcNewsFeedProcessedRange: defineAcNewsFeedProcessedRange(sequelize, DataTypes),
    AcNotification: defineAcNotification(sequelize, DataTypes),
    AcTranslationCache: defineAcTranslationCache(sequelize, DataTypes),
    AcWatching: defineAcWatching(sequelize, DataTypes),
  };

  for (const [name, model] of Object.entries(models)) {
    if (name !== model.name) throw new Error("Mismatched Sequelize model " + name);
    model.associate?.(models);
  }
  return models;
}
