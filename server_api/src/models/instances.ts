import type { Row as ModelRow } from "./queries.js";
import type { Attributes } from "./attributes.js";
import type { InstanceMethods } from "./methods.js";
import type { BelongsTo, HasMany, BelongsToMany } from "./associations.js";

// Nullable fields are already optional for inserts in Sequelize. Of the
// non-null columns, only generated values and real defaults may be omitted.
interface Defaults {
  Audio: "listenable";
  Campaign: "active";
  Community: "status";
  Group: "status";
  Organization: "status";
  Page: "published";
  Point: "content_type";
  Video: "viewable";
  AcDelayedNotification: "delivered";
  AcNewsFeedItem: "status";
  AcNewsFeedProcessedRange: "status";
  AcNotification: "status" | "viewed";
}
type Generated =
  "id" | "created_at" | "updated_at" | "createdAt" | "updatedAt" | "deleted";

// When two aliases generate an identical accessor Sequelize keeps the first.
type Row<K extends keyof Attributes> = ModelRow<
  Attributes[K],
  Extract<
    keyof Attributes[K],
    Generated | (K extends keyof Defaults ? Defaults[K] : never)
  >
> &
  (K extends keyof InstanceMethods ? InstanceMethods[K] : {});

export interface Audio
  extends
    Row<"Audio">,
    BelongsTo<"User", User>,
    BelongsToMany<"PostAudios", "PostAudio", Post>,
    BelongsToMany<"PointAudios", "PointAudio", Point> {}

export interface BulkStatusDispatch extends Row<"BulkStatusDispatch"> {}

export interface BulkStatusUpdate
  extends
    Row<"BulkStatusUpdate">,
    BelongsTo<"Group", Group>,
    BelongsTo<"Community", Community>,
    BelongsTo<"User", User> {}

export interface Campaign
  extends
    Row<"Campaign">,
    BelongsTo<"User", User>,
    BelongsTo<"Post", Post>,
    BelongsTo<"Group", Group>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Domain", Domain> {}

export interface Category
  extends
    Row<"Category">,
    HasMany<"Posts", "Post", Post>,
    BelongsTo<"Group", Group>,
    BelongsToMany<"CategoryIconImages", "CategoryIconImage", Image>,
    BelongsToMany<"CategoryHeaderImages", "CategoryHeaderImage", Image> {}

export interface Community
  extends
    Row<"Community">,
    HasMany<"Groups", "Group", Group>,
    HasMany<"CommunityFolders", "CommunityFolder", Community, "named">,
    Omit<
      BelongsTo<"CommunityFolder", Community, "named">,
      "createCommunityFolder"
    >,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"User", User>,
    BelongsToMany<"CommunityLogoVideos", "CommunityLogoVideo", Video>,
    BelongsToMany<"CommunityLogoImages", "CommunityLogoImage", Image>,
    BelongsToMany<"CommunityHeaderImages", "CommunityHeaderImage", Image>,
    BelongsToMany<"CommunityUsers", "CommunityUser", User>,
    BelongsToMany<"CommunityAdmins", "CommunityAdmin", User>,
    BelongsToMany<"CommunityPromoters", "CommunityPromoter", User>,
    HasMany<"Campaigns", "Campaign", Campaign> {}

export interface Domain
  extends
    Row<"Domain">,
    HasMany<"Communities", "Community", Community>,
    BelongsToMany<"DomainLogoVideos", "DomainLogoVideo", Video>,
    BelongsToMany<"DomainLogoImages", "DomainLogoImage", Image>,
    BelongsToMany<"DomainHeaderImages", "DomainHeaderImage", Image>,
    BelongsToMany<"Users", "User", User, "default">,
    BelongsToMany<"DomainUsers", "DomainUser", User>,
    BelongsToMany<"DomainAdmins", "DomainAdmin", User> {}

export interface Endorsement
  extends
    Row<"Endorsement">,
    BelongsTo<"Post", Post>,
    BelongsTo<"User", User> {}

export interface GeneralDataStore extends Row<"GeneralDataStore"> {}

export interface Group
  extends
    Row<"Group">,
    HasMany<"Posts", "Post", Post>,
    HasMany<"Points", "Point", Point>,
    HasMany<"Endorsements", "Endorsement", Endorsement>,
    HasMany<"Categories", "Category", Category>,
    BelongsTo<"Community", Community>,
    BelongsTo<"IsoCountry", IsoCountry>,
    BelongsTo<"User", User>,
    HasMany<"GroupFolders", "GroupFolder", Group, "named">,
    Omit<BelongsTo<"GroupFolder", Group, "named">, "createGroupFolder">,
    BelongsToMany<"Images", "Image", Image, "default">,
    BelongsToMany<"GroupLogoVideos", "GroupLogoVideo", Video>,
    BelongsToMany<"GroupLogoImages", "GroupLogoImage", Image>,
    BelongsToMany<"GroupHtmlVideos", "GroupHtmlVideo", Video>,
    BelongsToMany<"GroupHtmlImages", "GroupHtmlImage", Image>,
    BelongsToMany<"GroupHeaderImages", "GroupHeaderImage", Image>,
    BelongsToMany<"GroupUsers", "GroupUser", User>,
    BelongsToMany<"GroupAdmins", "GroupAdmin", User>,
    BelongsToMany<"GroupPromoters", "GroupPromoter", User>,
    HasMany<"Campaigns", "Campaign", Campaign> {}

export interface Image
  extends
    Row<"Image">,
    BelongsTo<"User", User>,
    BelongsToMany<"VideoImages", "VideoImage", Video>,
    BelongsToMany<"PostImages", "PostImage", Post>,
    BelongsToMany<"PostHeaderImages", "PostHeaderImage", Post>,
    BelongsToMany<"PostUserImages", "PostUserImage", Post>,
    BelongsToMany<"Groups", "Group", Group, "default">,
    BelongsToMany<"CommunityLogoImages", "CommunityLogoImage", Community>,
    BelongsToMany<"CommunityHeaderImages", "CommunityHeaderImage", Community>,
    BelongsToMany<"UserProfileImages", "UserProfileImage", User>,
    BelongsToMany<"UserHeaderImages", "UserHeaderImage", User>,
    BelongsToMany<"CategoryIconImages", "CategoryIconImage", Category>,
    BelongsToMany<"CategoryHeaderImages", "CategoryHeaderImage", Category>,
    BelongsToMany<"GroupLogoImages", "GroupLogoImage", Group>,
    BelongsToMany<"GroupHtmlImages", "GroupHtmlImage", Group>,
    BelongsToMany<"GroupHeaderImages", "GroupHeaderImage", Group>,
    BelongsToMany<"DomainLogoImages", "DomainLogoImage", Domain>,
    BelongsToMany<"DomainHeaderImages", "DomainHeaderImage", Domain> {}

export interface Invite
  extends
    Row<"Invite">,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"Post", Post>,
    BelongsTo<"FromUser", User, "named">,
    BelongsTo<"ToUser", User, "named"> {}

export interface IsoCountry
  extends Row<"IsoCountry">, HasMany<"Groups", "Group", Group> {}

export interface Organization
  extends
    Row<"Organization">,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"Community", Community>,
    BelongsTo<"User", User>,
    BelongsToMany<"OrgLogoImgs", "OrgLogoImg", Image>,
    BelongsToMany<"OrganizationHeaderImages", "OrganizationHeaderImage", Image>,
    BelongsToMany<"OrganizationUsers", "OrganizationUser", User>,
    BelongsToMany<"OrganizationAdmins", "OrganizationAdmin", User> {}

export interface Page
  extends
    Row<"Page">,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"User", User> {}

export interface Point
  extends
    Row<"Point">,
    BelongsTo<"PostStatusChange", PostStatusChange>,
    BelongsTo<"Post", Post>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"User", User>,
    BelongsTo<"Image", Image>,
    BelongsTo<"ParentPoint", Point, "named">,
    BelongsTo<"Group", Group>,
    HasMany<"PointRevisions", "PointRevision", PointRevision>,
    HasMany<"PointQualities", "PointQuality", PointQuality>,
    BelongsToMany<"PointVideos", "PointVideo", Video>,
    BelongsToMany<"PointAudios", "PointAudio", Audio> {}

export interface PointQuality
  extends
    Row<"PointQuality">,
    BelongsTo<"Point", Point>,
    BelongsTo<"User", User> {}

export interface PointRevision
  extends
    Row<"PointRevision">,
    BelongsTo<"Point", Point>,
    BelongsTo<"User", User> {}

export interface Post
  extends
    Row<"Post">,
    HasMany<"Points", "Point", Point>,
    HasMany<"Endorsements", "Endorsement", Endorsement>,
    HasMany<"PostRevisions", "PostRevision", PostRevision>,
    HasMany<"Ratings", "Rating", Rating>,
    BelongsTo<"Category", Category>,
    BelongsTo<"User", User>,
    BelongsTo<"Group", Group>,
    BelongsToMany<"PostImages", "PostImage", Image>,
    BelongsToMany<"PostHeaderImages", "PostHeaderImage", Image>,
    BelongsToMany<"PostUserImages", "PostUserImage", Image>,
    BelongsToMany<"PostVideos", "PostVideo", Video>,
    BelongsToMany<"PostAudios", "PostAudio", Audio> {}

export interface PostRevision
  extends
    Row<"PostRevision">,
    BelongsTo<"Post", Post>,
    BelongsTo<"User", User> {}

export interface PostStatusChange
  extends
    Row<"PostStatusChange">,
    BelongsTo<"Post", Post>,
    BelongsTo<"User", User>,
    HasMany<"PointRevisions", "PointRevision", PointRevision>,
    HasMany<"PointQualities", "PointQuality", PointQuality> {}

export interface Promotion
  extends
    Row<"Promotion">,
    BelongsTo<"Group", Group>,
    BelongsTo<"Post", Post>,
    BelongsTo<"User", User> {}

export interface Rating
  extends
    Row<"Rating">,
    BelongsTo<"Post", Post>,
    BelongsTo<"Point", Point>,
    BelongsTo<"User", User> {}

export interface Relationship
  extends
    Row<"Relationship">,
    BelongsTo<"User", User, "named">,
    BelongsTo<"OtherUser", User, "named"> {}

export interface RequestToJoin
  extends
    Row<"RequestToJoin">,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"User", User> {}

export interface User
  extends
    Row<"User">,
    HasMany<"Posts", "Post", Post>,
    HasMany<"Points", "Point", Point>,
    HasMany<"Endorsements", "Endorsement", Endorsement>,
    HasMany<"PointQualities", "PointQuality", PointQuality>,
    HasMany<"UserLegacyPasswords", "UserLegacyPassword", UserLegacyPassword>,
    BelongsToMany<"GroupUsers", "GroupUser", Group>,
    BelongsToMany<"CommunityUsers", "CommunityUser", Community>,
    BelongsToMany<"DomainUsers", "DomainUser", Domain>,
    BelongsToMany<"UserProfileImages", "UserProfileImage", Image>,
    BelongsToMany<"UserHeaderImages", "UserHeaderImage", Image>,
    BelongsToMany<"DomainAdmins", "DomainAdmin", Domain>,
    BelongsToMany<"CommunityAdmins", "CommunityAdmin", Community>,
    BelongsToMany<"CommunityPromoters", "CommunityPromoter", Community>,
    BelongsToMany<"GroupAdmins", "GroupAdmin", Group>,
    BelongsToMany<"GroupPromoters", "GroupPromoter", Group>,
    BelongsToMany<"OrganizationAdmins", "OrganizationAdmin", Organization>,
    BelongsToMany<"OrganizationUsers", "OrganizationUser", Organization>,
    BelongsToMany<"UserProfileVideos", "UserProfileVideo", Video>,
    HasMany<"Campaigns", "Campaign", Campaign> {
  loginProvider?: string;
  provider?: string;
  UserSSN?: string | null;
  isSamlEmployee?: boolean;
}

export interface UserLegacyPassword
  extends Row<"UserLegacyPassword">, BelongsTo<"User", User> {}

export interface Video
  extends
    Row<"Video">,
    BelongsTo<"User", User>,
    BelongsToMany<"PostVideos", "PostVideo", Post>,
    BelongsToMany<"VideoImages", "VideoImage", Image>,
    BelongsToMany<"PointVideos", "PointVideo", Point>,
    BelongsToMany<"UserProfileVideos", "UserProfileVideo", User>,
    BelongsToMany<"CommunityLogoVideos", "CommunityLogoVideo", Community>,
    BelongsToMany<"GroupLogoVideos", "GroupLogoVideo", Group>,
    BelongsToMany<"GroupHtmlVideos", "GroupHtmlVideo", Group>,
    BelongsToMany<"DomainLogoVideos", "DomainLogoVideo", Domain> {}

export interface AcActivity
  extends
    Row<"AcActivity">,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"Post", Post>,
    BelongsTo<"Point", Point>,
    BelongsTo<"Invite", Invite>,
    BelongsTo<"User", User>,
    BelongsTo<"Image", Image>,
    BelongsTo<"PostStatusChange", PostStatusChange>,
    Omit<BelongsToMany<"Users", "User", User, "default">, "createUser">,
    BelongsToMany<"AcActivities", "AcActivity", AcNotification> {}

export interface AcBackgroundJob extends Row<"AcBackgroundJob"> {}

export interface AcCampaign
  extends
    Row<"AcCampaign">,
    BelongsTo<"AcList", AcList>,
    BelongsTo<"User", User> {}

export interface AcClientActivity extends Row<"AcClientActivity"> {}

export interface AcDelayedNotification
  extends
    Row<"AcDelayedNotification">,
    BelongsToMany<"AcNotifications", "AcNotification", AcNotification>,
    BelongsTo<"User", User> {}

export interface AcFollowing
  extends
    Row<"AcFollowing">,
    BelongsTo<"User", User>,
    BelongsTo<"OtherUser", User, "named"> {}

export interface AcList
  extends
    Row<"AcList">,
    BelongsTo<"Post", Post>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"User", User> {}

export interface AcListUser
  extends
    Row<"AcListUser">,
    BelongsTo<"AcList", AcList>,
    BelongsTo<"User", User> {}

export interface AcMute
  extends
    Row<"AcMute">,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"Post", Post>,
    BelongsTo<"Point", Point>,
    BelongsTo<"User", User>,
    BelongsTo<"OtherUser", User, "named"> {}

export interface AcNewsFeedItem
  extends
    Row<"AcNewsFeedItem">,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"Post", Post>,
    BelongsTo<"Point", Point>,
    BelongsTo<"User", User>,
    BelongsTo<"Promotion", Promotion>,
    BelongsTo<"AcNotification", AcNotification>,
    BelongsTo<"AcActivity", AcActivity> {}

export interface AcNewsFeedProcessedRange
  extends
    Row<"AcNewsFeedProcessedRange">,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"Post", Post>,
    BelongsTo<"User", User> {}

export interface AcNotification
  extends
    Row<"AcNotification">,
    BelongsToMany<"AcActivities", "AcActivity", AcActivity>,
    BelongsToMany<
      "AcDelayedNotifications",
      "AcDelayedNotification",
      AcDelayedNotification
    >,
    BelongsTo<"User", User> {}

export interface AcTranslationCache extends Row<"AcTranslationCache"> {}

export interface AcWatching
  extends
    Row<"AcWatching">,
    BelongsTo<"Domain", Domain>,
    BelongsTo<"Community", Community>,
    BelongsTo<"Group", Group>,
    BelongsTo<"Post", Post>,
    BelongsTo<"Point", Point>,
    BelongsTo<"User", User>,
    BelongsTo<"WatchingUser", User, "named"> {}

export interface Instances {
  Audio: Audio;
  BulkStatusDispatch: BulkStatusDispatch;
  BulkStatusUpdate: BulkStatusUpdate;
  Campaign: Campaign;
  Category: Category;
  Community: Community;
  Domain: Domain;
  Endorsement: Endorsement;
  GeneralDataStore: GeneralDataStore;
  Group: Group;
  Image: Image;
  Invite: Invite;
  IsoCountry: IsoCountry;
  Organization: Organization;
  Page: Page;
  Point: Point;
  PointQuality: PointQuality;
  PointRevision: PointRevision;
  Post: Post;
  PostRevision: PostRevision;
  PostStatusChange: PostStatusChange;
  Promotion: Promotion;
  Rating: Rating;
  Relationship: Relationship;
  RequestToJoin: RequestToJoin;
  User: User;
  UserLegacyPassword: UserLegacyPassword;
  Video: Video;
  AcActivity: AcActivity;
  AcBackgroundJob: AcBackgroundJob;
  AcCampaign: AcCampaign;
  AcClientActivity: AcClientActivity;
  AcDelayedNotification: AcDelayedNotification;
  AcFollowing: AcFollowing;
  AcList: AcList;
  AcListUser: AcListUser;
  AcMute: AcMute;
  AcNewsFeedItem: AcNewsFeedItem;
  AcNewsFeedProcessedRange: AcNewsFeedProcessedRange;
  AcNotification: AcNotification;
  AcTranslationCache: AcTranslationCache;
  AcWatching: AcWatching;
}
