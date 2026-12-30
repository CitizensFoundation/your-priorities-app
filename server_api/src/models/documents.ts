// JSONB documents are extensible across deployments. Give frequently used
// fields their shared client types while retaining server-only properties.
interface HomeScreen {
  appHomeScreenIconImageId?: number | string;
  appHomeScreenShortName?: string;
}
export type DomainConfiguration = HomeScreen &
  Partial<YpDomainConfiguration> & {
    ziggeoApplicationToken?: string;
    preloadCssUrl?: string;
    plausibleDataDomains?: string;
    ga4Tag?: string;
    forceSecureSamlEmployeeLogin?: boolean;
    customSAMLErrorHTML?: string;
    useNewVersion?: boolean;
  };
export type CommunityConfiguration = HomeScreen &
  Omit<Partial<YpCommunityConfiguration>, "ssnLoginListDataId"> & {
    muteNotificationsForEndorsements?: boolean;
    ssnLoginListDataId?: number | null;
    recalculateCountersRecursively?: boolean;
    externalId?: string;
    projectId?: string | number;
    registrationQuestionsJson?: YpStructuredQuestionData[] | null;
  };
export type GroupConfiguration = Partial<YpGroupConfiguration>;
export type PostData = Omit<NonNullable<YpPostData["data"]>, "attachment"> &
  ModeratedData & {
    submittedBlocked?: boolean;
    contact?: {
      name?: string | null;
      telephone?: string | null;
      email?: string | null;
      address?: string | null;
    };
    attachment?: { filename?: string | null; url?: string | null };
    publicPrivateData?: unknown;
  };
type PostPublicFields = NonNullable<YpPostData["public_data"]>;
interface RatingTotals {
  count: number;
  sum: number;
  averageRating: number | null;
}
export type PublicPostData = Omit<
  Partial<PostPublicFields>,
  "transcript" | "ratings"
> & {
  ratings?: Record<number, RatingTotals>;
  displayUserNameWithIdea?: boolean;
  transcript?: Partial<PostPublicFields["transcript"]> & {
    audioId?: number;
    videoId?: number;
    inProgressDate?: Date | string;
    error?: string | null;
  };
};
export type PublicPointData = YpPointPublicData & {
  admin_comment?: {
    userName?: string;
    userId?: number;
    createdAt?: string | Date;
  };
  transcript?: { text?: string };
};
export type UserProfile = Partial<YpUserProfileData> & {
  isAnonymousUser?: boolean;
  trackingParameters?: unknown;
};
export type NotificationSettings = Partial<AcNotificationSettingsData>;

export interface OAuthKeys {
  client_id?: string;
  client_secret?: string;
}
export interface SecretKeys {
  facebook?: OAuthKeys;
  google?: OAuthKeys;
  github?: OAuthKeys;
  twitter?: OAuthKeys;
  oidc?: OAuthKeys & {
    issuer?: string;
    authorizationURL?: string;
    tokenURL?: string;
    userInfoURL?: string;
    endSessionURL?: string;
  };
  saml?: {
    entryPoint?: string;
    callbackUrl?: string;
    issuer?: string;
    identifierFormat?: string;
    cert?: string;
  };
}
export type PublicKeys = NonNullable<YpDomainData["public_api_keys"]>;
export interface PrivateProfile {
  apiKey?: string;
  registration_answers?: unknown;
  oidc_provider?: string;
  saml_provider?: string;
  saml_agency?: string;
}

export type BulkTemplates = Record<string, unknown> | Record<string, unknown>[];

export interface BulkConfig {
  templates?: BulkTemplates | null;
  groups: { id: number; name: string; posts: BulkPost[] }[];
  emailHeader?: string;
  emailFooter?: string;
}

export interface BulkPost {
  changeStatusTo?: number | string | null;
  selectedTemplateName?: string | null;
  templateName?: string | null;
  customMessage?: string | null;
  id: number;
  name: string;
  location: YpLocationData | null;
  currentOfficialStatus: number | null;
  newOfficialStatus: number | null;
  selectedTemplateTitle: string | null;
  uniqueStatusMessage: string | null;
  moveToGroupId: number | null;
}

export interface ListUserData {
  openCount: number;
  sentCount: number;
  completeCount: number;
}

export type ActivityObject = Record<string, unknown>;
export type ActivityContext = Record<string, unknown>;

export interface ModerationReport {
  date: Date | string;
  source: string;
  userId: number | null;
  userEmail?: string | null;
}
type Likelihood = string | number | null;
export interface MediaReview {
  mediaId: number;
  mediaType: "Image" | "Video";
  adult?: Likelihood;
  violence?: Likelihood;
  racy?: Likelihood;
  medical?: Likelihood;
  spoof?: Likelihood;
}
export interface Moderation extends YpToxicityScore {
  imageReviews?: MediaReview[];
  lastReportedBy?: ModerationReport[];
  textUsedForScore?: string;
  rawToxicityResults?: object;
  affinityScore?: number;
  compassionScore?: number;
  curiosityScore?: number;
  nuanceScore?: number;
  personalStoryScore?: number;
  reasoningScore?: number;
  respectScore?: number;
}
export interface CommunityData extends ModeratedData {
  fraudDeletionsAuditLogs?: {
    logId: number;
    date: Date | string;
    userName: string;
  }[];
  lastFraudScanResults?: { collectionType: string; count: number }[];
}

export interface ModeratedData {
  labels?: { images?: object[] };
  moderation?: Moderation;
  [field: string]: unknown;
}
