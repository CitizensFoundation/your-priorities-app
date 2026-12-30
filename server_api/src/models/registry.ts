import { projections } from "./projections.js";
import type { BackendSequelize, ModelRegistry } from "./types.js";
import type { Sequelize } from "sequelize";
import { DataTypes } from "./schema.js";
import defineAudio from "./audio.js";
import defineBulkStatusUpdate, {
  defineBulkStatusDispatch,
} from "./bulk_status_update.js";
import defineCampaign from "./campaign.js";
import defineCategory from "./category.js";
import defineCommunity from "./community.js";
import defineDomain from "./domain.js";
import defineEndorsement from "./endorsement.js";
import defineGeneralDataStore from "./general_data_store.js";
import defineGroup from "./group.js";
import defineImage from "./image.js";
import defineInvite from "./invite.js";
import defineIsoCountry from "./iso_country.js";
import defineOrganization from "./organization.js";
import definePage from "./page.js";
import definePoint from "./point.js";
import definePointQuality from "./point_quality.js";
import definePointRevision from "./point_revision.js";
import definePost from "./post.js";
import definePostRevision from "./post_revision.js";
import definePostStatusChange from "./post_status_change.js";
import definePromotion from "./promotion.js";
import defineRating from "./rating.js";
import defineRelationship from "./relationship.js";
import defineRequestToJoin from "./request_to_join.js";
import defineUser from "./user.js";
import defineUserLegacyPassword from "./user_legacy_password.js";
import defineVideo from "./video.js";
import defineAcActivity from "../services/models/ac_activity.js";
import defineAcBackgroundJob from "../services/models/ac_background_job.js";
import defineAcCampaign from "../services/models/ac_campaign.js";
import defineAcClientActivity from "../services/models/ac_client_activity.js";
import defineAcDelayedNotification from "../services/models/ac_delayed_notification.js";
import defineAcFollowing from "../services/models/ac_following.js";
import defineAcList from "../services/models/ac_list.js";
import defineAcListUser from "../services/models/ac_list_users.js";
import defineAcMute from "../services/models/ac_mute.js";
import defineAcNewsFeedItem from "../services/models/ac_news_feed_item.js";
import defineAcNewsFeedProcessedRange from "../services/models/ac_news_feed_processed_range.js";
import defineAcNotification from "../services/models/ac_notification.js";
import defineAcTranslationCache from "../services/models/ac_translation_cache.js";
import defineAcWatching from "../services/models/ac_watching.js";

/**
 * Define every table before wiring associations, in the original load order.
 * Creating a registry does not connect, sync, or run migrations.
 */
export function registerModels(connection: Sequelize): ModelRegistry {
  // This is the one boundary between Sequelize’s generic constructors and the
  // application registry. Model contract tests check its runtime metadata.
  const sequelize = connection as unknown as BackendSequelize;
  const models = {
    Audio: defineAudio(sequelize, DataTypes),
    BulkStatusDispatch: defineBulkStatusDispatch(sequelize, DataTypes),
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
    AcNewsFeedProcessedRange: defineAcNewsFeedProcessedRange(
      sequelize,
      DataTypes,
    ),
    AcNotification: defineAcNotification(sequelize, DataTypes),
    AcTranslationCache: defineAcTranslationCache(sequelize, DataTypes),
    AcWatching: defineAcWatching(sequelize, DataTypes),
  };

  for (const [name, fields] of Object.entries(projections)) {
    Object.assign(models[name as keyof typeof projections], fields);
  }
  for (const [name, model] of Object.entries(models)) {
    if (name !== model.name)
      throw new Error("Mismatched Sequelize model " + name);
    model.associate?.(models);
  }
  return models;
}
