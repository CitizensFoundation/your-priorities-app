import type { ForeignKey } from "sequelize";
import type { MediaMeta } from "./media/types.js";
import type {
  CommunityData,
  ModeratedData,
  DomainConfiguration,
  SecretKeys,
  PublicKeys,
  GroupConfiguration,
  CommunityConfiguration,
  PostData,
  PublicPostData,
  PublicPointData,
  UserProfile,
  PrivateProfile,
  NotificationSettings,
  BulkConfig,
  BulkTemplates,
  ListUserData,
  ActivityObject,
  ActivityContext,
} from "./documents.js";

// Added by Sequelize when it wires associations after all factories have run.
export type AssociationId = ForeignKey<number> | null;

export interface Timestamps {
  id: number;
  created_at: Date;
  updated_at: Date;
}

// These are database columns. Public API projections and loaded relations differ.
export interface Attributes {
  Audio: Timestamps & {
    name: string | null;
    description: string | null;
    meta: MediaMeta | null;
    public_meta: Record<string, unknown> | null;
    formats: string[] | null;
    listens: string | number | null;
    long_listens: string | number | null;
    user_id: number | null;
    listenable: boolean;
    ip_address: string;
    user_agent: string;
    deleted: boolean;
  };
  BulkStatusDispatch: {
    bulk_status_update_id: number;
    activity_id: number;
    lease_until: Date | null;
  };
  BulkStatusUpdate: Timestamps & {
    config: BulkConfig | null;
    templates: BulkTemplates | null;
    name: string;
    sent_at: Date | null;
    deleted: boolean;
    group_id: AssociationId;
    community_id: AssociationId;
    user_id: AssociationId;
  };
  Campaign: Timestamps & {
    configuration: Record<string, unknown> | null;
    user_id: number;
    post_id: number | null;
    group_id: number | null;
    community_id: number | null;
    domain_id: number | null;
    deleted: boolean;
    active: boolean;
    CommunityId: AssociationId;
    GroupId: AssociationId;
    UserId: AssociationId;
  };
  Category: Timestamps & {
    name: string;
    description: string;
    deleted: boolean;
    icon_file_name: string | null;
    language: string | null;
    group_id: AssociationId;
  };
  Community: Timestamps & {
    name: string;
    hostname: string;
    access: number;
    deleted: boolean;
    default_locale: string | null;
    google_analytics_code: string | null;
    description: string | null;
    website: string | null;
    is_community_folder: boolean | null;
    in_community_folder_id: number | null;
    ip_address: string;
    user_agent: string;
    weight: number | null;
    status: string;
    counter_posts: number | null;
    counter_points: number | null;
    counter_groups: number | null;
    counter_users: number | null;
    counter_organizations: number | null;
    counter_flags: number | null;
    only_admins_can_create_groups: boolean | null;
    theme_id: number | null;
    other_social_media_info: Record<string, unknown> | null;
    configuration: CommunityConfiguration | null;
    language: string | null;
    data: CommunityData | null;
    domain_id: AssociationId;
    user_id: AssociationId;
  };
  Domain: Timestamps & {
    name: string;
    domain_name: string;
    access: number;
    deleted: boolean;
    default_locale: string;
    description: string | null;
    message_to_users: string | null;
    message_for_new_idea: string | null;
    ip_address: string;
    user_agent: string;
    google_analytics_code: string | null;
    counter_communities: number | null;
    counter_users: number | null;
    counter_groups: number | null;
    counter_points: number | null;
    counter_posts: number | null;
    counter_organizations: number | null;
    only_admins_can_create_communities: boolean | null;
    theme_id: number | null;
    other_social_media_info: Record<string, unknown> | null;
    secret_api_keys: SecretKeys | null;
    public_api_keys: PublicKeys | null;
    info_texts: Record<string, unknown> | null;
    configuration: DomainConfiguration | null;
    language: string | null;
    data: Record<string, unknown> | null;
  };
  Endorsement: Timestamps & {
    value: number;
    status: string;
    ip_address: string;
    user_agent: string;
    deleted: boolean;
    data: Record<string, unknown> | null;
    post_id: AssociationId;
    user_id: AssociationId;
    group_id: AssociationId;
    PostId: AssociationId;
    UserId: AssociationId;
  };
  GeneralDataStore: Timestamps & {
    data: Record<string, unknown> | null;
  };
  Group: Timestamps & {
    name: string;
    access: number;
    deleted: boolean;
    google_analytics_code: string | null;
    objectives: string | null;
    message_for_new_idea: string | null;
    message_to_users: string | null;
    is_group_folder: boolean | null;
    in_group_folder_id: number | null;
    weight: number | null;
    status: string;
    counter_posts: number | null;
    counter_points: number | null;
    counter_users: number | null;
    counter_flags: number | null;
    theme_id: number | null;
    configuration: GroupConfiguration | null;
    private_access_configuration:
      | (Partial<YpGroupPrivateAccessConfiguration> & { agentId?: number })[]
      | null;
    language: string | null;
    data: ModeratedData | null;
    community_id: AssociationId;
    iso_country_id: AssociationId;
    user_id: AssociationId;
  };
  Image: Timestamps & {
    name: string | null;
    description: string | null;
    license: string | null;
    cc_url: string | null;
    original_url: string | null;
    photographer_name: string | null;
    formats: string | null;
    original_filename: string | null;
    s3_bucket_name: string | null;
    ip_address: string;
    user_agent: string;
    location: Record<string, unknown> | null;
    deleted: boolean;
    user_id: AssociationId;
  };
  Invite: Timestamps & {
    type: number;
    expires_at: Date | null;
    token: string | null;
    joined_at: Date | null;
    metadata: Record<string, unknown> | null;
    deleted: boolean;
    community_id: AssociationId;
    group_id: AssociationId;
    post_id: AssociationId;
    from_user_id: AssociationId;
    to_user_id: AssociationId;
  };
  IsoCountry: Timestamps & {
    code: string | null;
    country_english_name: string | null;
  };
  Organization: Timestamps & {
    name: string;
    description: string | null;
    address: string | null;
    phone_number: string | null;
    access: number;
    status: string;
    deleted: boolean;
    website: string | null;
    ip_address: string;
    user_agent: string;
    weight: number | null;
    counter_users: number | null;
    theme_id: number | null;
    domain_id: AssociationId;
    community_id: AssociationId;
    user_id: AssociationId;
  };
  Page: Timestamps & {
    title: Record<string, string>;
    content: Record<string, string>;
    weight: number | null;
    published: boolean;
    deleted: boolean;
    legacy_page_id: number | null;
    legacy_new_domain_id: number | null;
    domain_id: AssociationId;
    community_id: AssociationId;
    group_id: AssociationId;
    user_id: AssociationId;
  };
  Point: Timestamps & {
    name: string | null;
    content_type: number;
    content: string;
    status: string;
    value: number;
    website: string | null;
    deleted: boolean;
    deleted_at: Date | null;
    ip_address: string;
    user_agent: string;
    counter_revisions: number | null;
    counter_quality_up: number | null;
    counter_quality_down: number | null;
    counter_flags: number | null;
    embed_data: Record<string, unknown> | null;
    data: ModeratedData | null;
    public_data: PublicPointData | null;
    language: string | null;
    group_id: AssociationId;
    post_status_change_id: AssociationId;
    post_id: AssociationId;
    community_id: AssociationId;
    domain_id: AssociationId;
    user_id: AssociationId;
    image_id: AssociationId;
    parent_point_id: AssociationId;
    PostId: AssociationId;
    UserId: AssociationId;
  };
  PointQuality: Timestamps & {
    value: number;
    status: string;
    ip_address: string;
    user_agent: string;
    deleted: boolean;
    data: Record<string, unknown> | null;
    PointId: AssociationId;
    point_id: AssociationId;
    user_id: AssociationId;
    PostStatusChangeId: AssociationId;
    UserId: AssociationId;
  };
  PointRevision: Timestamps & {
    name: string | null;
    content: string;
    status: string;
    value: number;
    website: string | null;
    ip_address: string;
    user_agent: string;
    embed_data: Record<string, unknown> | null;
    deleted: boolean;
    PointId: AssociationId;
    point_id: AssociationId;
    user_id: AssociationId;
    PostStatusChangeId: AssociationId;
  };
  Post: Timestamps & {
    content_type: number;
    name: string;
    description: string;
    status: string;
    official_status: number | null;
    ip_address: string;
    user_agent: string;
    deleted: boolean;
    deleted_at: Date | null;
    status_changed_at: Date | null;
    official_status_changed_at: Date | null;
    counter_endorsements_up: number | null;
    counter_endorsements_down: number | null;
    counter_points: number | null;
    counter_all_activities: number | null;
    counter_main_activities: number | null;
    counter_impressions: number | null;
    counter_flags: number | null;
    data: PostData | null;
    public_data: PublicPostData | null;
    position: number | null;
    location: YpLocationData | null;
    cover_media_type: string | null;
    legacy_post_id: number | null;
    user_interaction_profile: Record<string, unknown> | null;
    language: string | null;
    CategoryId: AssociationId;
    group_id: AssociationId;
    category_id: AssociationId;
    user_id: AssociationId;
    UserId: AssociationId;
  };
  PostRevision: Timestamps & {
    name: string;
    description: string;
    data: Record<string, unknown> | null;
    deleted: boolean;
    PostId: AssociationId;
    post_id: AssociationId;
    user_id: AssociationId;
  };
  PostStatusChange: Timestamps & {
    subject: string | null;
    content: string;
    status: string;
    status_changed_to: string | null;
    published_at: Date | null;
    ip_address: string;
    user_agent: string;
    deleted: boolean;
    post_id: AssociationId;
    user_id: AssociationId;
  };
  Promotion: Timestamps & {
    content: string;
    status: string;
    cost: number;
    per_viewer_cost: number | null;
    spent: number | null;
    position: number | null;
    finished_at: Date | null;
    counter_up_endorsements: number | null;
    counter_down_endorsements: number | null;
    counter_skips: number | null;
    counter_views: number | null;
    deleted: boolean;
    group_id: AssociationId;
    post_id: AssociationId;
    user_id: AssociationId;
  };
  Rating: Timestamps & {
    value: number;
    type_index: number;
    ip_address: string;
    user_agent: string;
    deleted: boolean;
    data: Record<string, unknown> | null;
    PostId: AssociationId;
    post_id: AssociationId;
    point_id: AssociationId;
    user_id: AssociationId;
  };
  Relationship: Timestamps & {
    relationship_type: number;
    user_id: AssociationId;
    other_user_id: AssociationId;
  };
  RequestToJoin: Timestamps & {
    type: number;
    community_id: AssociationId;
    group_id: AssociationId;
    user_id: AssociationId;
  };
  User: Timestamps & {
    name: string;
    email: string | null;
    status: string;
    ssn: string | null;
    age_group: string | null;
    post_code: string | null;
    my_gender: string | null;
    description: string | null;
    profile_data: UserProfile | null;
    private_profile_data: PrivateProfile | null;
    deleted: boolean;
    facebook_id: string | number | null;
    facebook_profile: Record<string, unknown> | null;
    twitter_id: string | number | null;
    twitter_profile: Record<string, unknown> | null;
    google_id: string | number | null;
    google_profile: Record<string, unknown> | null;
    github_id: string | number | null;
    github_profile: Record<string, unknown> | null;
    buddy_icon_file_name: string | null;
    twitter_profile_image_url: string | null;
    encrypted_password: string | null;
    default_locale: string | null;
    reset_password_token: string | null;
    reset_password_expires: Date | null;
    notifications_settings: NotificationSettings | null;
    interaction_profile: Record<string, unknown> | null;
    counter_login: number | null;
    last_login_at: Date | null;
    social_points: number | null;
    legacy_user_id: number | null;
    legacy_new_domain_id: number | null;
    theme_id: number | null;
    legacy_passwords_disabled: boolean | null;
    privacy_settings: Record<string, unknown> | null;
    ignore_list: Record<string, unknown> | null;
  };
  UserLegacyPassword: {
    id: number;
    encrypted_password: string;
    createdAt: Date;
    updatedAt: Date;
    UserId: AssociationId;
    user_id: AssociationId;
  };
  Video: Timestamps & {
    name: string | null;
    description: string | null;
    meta: MediaMeta | null;
    public_meta: Record<string, unknown> | null;
    formats: string[] | null;
    views: string | number | null;
    long_views: string | number | null;
    user_id: number | null;
    viewable: boolean;
    ip_address: string;
    user_agent: string;
    deleted: boolean;
  };
  AcActivity: Timestamps & {
    access: number;
    type: string;
    sub_type: string | null;
    status: string;
    object: ActivityObject | null;
    actor: Record<string, unknown> | null;
    target: Record<string, unknown> | null;
    context: ActivityContext | null;
    user_interaction_profile: Record<string, unknown> | null;
    deleted: boolean;
    domain_id: AssociationId;
    community_id: AssociationId;
    group_id: AssociationId;
    post_id: AssociationId;
    point_id: AssociationId;
    invite_id: AssociationId;
    user_id: AssociationId;
    image_id: AssociationId;
    post_status_change_id: AssociationId;
  };
  AcBackgroundJob: Timestamps & {
    progress: number | null;
    error: string | null;
    data: object | null;
    internal_data: object | null;
  };
  AcCampaign: Timestamps & {
    data: Partial<ListUserData> | null;
    user_id: number;
    ac_list_id: number;
  };
  AcClientActivity: Timestamps & {
    type: string;
    sub_type: string | null;
    domain_id: number | null;
    community_id: number | null;
    group_id: number | null;
    user_id: number | null;
    post_id: number | null;
    object: Record<string, unknown> | null;
    actor: Record<string, unknown> | null;
    target: Record<string, unknown> | null;
    context: Record<string, unknown> | null;
  };
  AcDelayedNotification: Timestamps & {
    method: number;
    frequency: number;
    type: string;
    delivered: boolean;
    delivered_at: Date | null;
    deleted: boolean;
    user_id: AssociationId;
  };
  AcFollowing: Timestamps & {
    value: number | null;
    deleted: boolean;
    user_id: AssociationId;
    OtherUserId: AssociationId;
  };
  AcList: Timestamps & {
    data: Record<string, unknown> | null;
    user_id: number;
    group_id: number | null;
    community_id: number | null;
    post_id: number | null;
  };
  AcListUser: Timestamps & {
    data: ListUserData | null;
    user_id: number | null;
    ac_list_id: number;
  };
  AcMute: Timestamps & {
    deleted: boolean;
    domain_id: AssociationId;
    community_id: AssociationId;
    group_id: AssociationId;
    post_id: AssociationId;
    point_id: AssociationId;
    user_id: AssociationId;
    OtherUserId: AssociationId;
  };
  AcNewsFeedItem: Timestamps & {
    type: string;
    latest_activity_at: Date;
    status: string;
    deleted: boolean;
    domain_id: AssociationId;
    community_id: AssociationId;
    group_id: AssociationId;
    post_id: AssociationId;
    point_id: AssociationId;
    user_id: AssociationId;
    promotion_id: AssociationId;
    ac_notification_id: AssociationId;
    ac_activity_id: AssociationId;
  };
  AcNewsFeedProcessedRange: Timestamps & {
    latest_activity_at: Date;
    oldest_activity_at: Date;
    status: string;
    deleted: boolean;
    domain_id: AssociationId;
    community_id: AssociationId;
    group_id: AssociationId;
    post_id: AssociationId;
    user_id: AssociationId;
  };
  AcNotification: Timestamps & {
    priority: number;
    type: string;
    status: string;
    sent_email: number | null;
    sent_push: number | null;
    processed_at: Date | null;
    user_interaction_profile: Record<string, unknown> | null;
    from_notification_setting: string | null;
    viewed: boolean;
    deleted: boolean;
    user_id: AssociationId;
  };
  AcTranslationCache: Timestamps & {
    index_key: string;
    content: string;
  };
  AcWatching: Timestamps & {
    priority: number;
    type: number;
    deleted: boolean;
    domain_id: AssociationId;
    community_id: AssociationId;
    group_id: AssociationId;
    post_id: AssociationId;
    point_id: AssociationId;
    user_id: AssociationId;
    WatchingUserId: AssociationId;
  };
}
