// JSONB documents are extensible across deployments. Give frequently used
// fields their shared client types while retaining server-only properties.
export type DomainConfiguration = Partial<YpDomainConfiguration> & {
  customSAMLErrorHTML?: string;
  useNewVersion?: boolean;
};
export type CommunityConfiguration = Partial<YpCommunityConfiguration>;
export type GroupConfiguration = Partial<YpGroupConfiguration>;
export type PostData = NonNullable<YpPostData["data"]>;
export type PublicPostData = Partial<NonNullable<YpPostData["public_data"]>>;
export type PublicPointData = YpPointPublicData;
export type UserProfile = Partial<YpUserProfileData> & {
  isAnonymousUser?: boolean;
};
export type NotificationSettings = Partial<AcNotificationSettingsData>;

export interface SecretKeys {
  facebook?: { client_id: string; client_secret: string };
}
export type PublicKeys = NonNullable<YpDomainData["public_api_keys"]>;
export interface PrivateProfile {
  saml_provider?: string;
  saml_agency?: string;
}

export interface BulkConfig {
  groups: { id: number; name: string; posts: BulkPost[] }[];
  emailHeader?: string;
  emailFooter?: string;
}

export interface BulkPost {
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
