import type { BulkConfig } from "./documents.js";
import type { User, Community, AcList, AcBackgroundJob } from "./instances.js";
export type Done<T = void> = (error?: unknown, result?: T) => void;
export type DbId = string | number;

export interface ImageSelection {
  uploadedIconImageId?: DbId;
  uploadedLogoImageId?: DbId;
  uploadedHeaderImageId?: DbId;
  uploadedProfileImageId?: DbId;
}

export interface InstanceMethods {
  Category: {
    setupIconImage(body: ImageSelection, done: Done): void;
    setupHeaderImage(body: ImageSelection, done: Done): void;
    setupImages(body: ImageSelection, done: Done): void;
  };
  BulkStatusUpdate: {
    initializeConfig(
      emailHeader: string,
      emailFooter: string,
      done: Done<BulkConfig>,
    ): void;
  };
}

export interface StaticMethods {
  AcList: {
    getList(groupId: DbId, done: Done<[AcList, boolean]>): void;
    addListUsers(
      listId: DbId,
      body: { listUsersEntries: { sms: string }[] },
      done: Done,
    ): Promise<void>;
  };
  AcCampaign: {
    updateCampaignAndUser(
      parameters: { yu: DbId; yc: DbId },
      key: "openCount" | "completeCount",
      done: Done,
    ): Promise<void>;
    sendCampaign(campaignId: DbId, done: Done): void;
    getSendStatus(jobId: DbId, done: Done<AcBackgroundJob | null>): void;
  };
  AcBackgroundJob: {
    createJob(data: object, internalData: object, done: Done<number>): void;
    createJobAsync(
      data: object,
      internalData: object,
    ): Promise<AcBackgroundJob>;
    updateProgress(jobId: DbId, progress: number, done: Done): void;
    updateProgressAsync(jobId: DbId, progress: number): Promise<[number]>;
    updateDataAsync(jobId: DbId, data: object): Promise<[number]>;
    updateErrorAsync(jobId: DbId, error: string): Promise<[number]>;
    destroyJobAsync(jobId: DbId): Promise<number>;
  };
  Post: {
    addFullTextIndex(): void;
    getSearchVector(): string;
  };
  Domain: {
    ACCESS_PUBLIC: number;
    ACCESS_CLOSED: number;
    ACCESS_SECRET: number;
  };
  Community: {
    ACCESS_PUBLIC: number;
    ACCESS_CLOSED: number;
    ACCESS_SECRET: number;
  };
  Group: {
    ACCESS_PUBLIC: number;
    ACCESS_CLOSED: number;
    ACCESS_SECRET: number;
    ACCESS_OPEN_TO_COMMUNITY: number;
  };
  AcNotification: {
    defaultNotificationSettings: import("./documents.js").NotificationSettings;
    anonymousNotificationSettings: import("./documents.js").NotificationSettings;
  };
  Relationship: {
    RELATIONSHIP_FRIEND: number;
    RELATIONSHIP_FOLLOW: number;
  };
  RequestToJoin: {
    JOIN_GROUP: number;
    JOIN_COMMUNITY: number;
  };
  Invite: {
    INVITE_TO_GROUP: number;
    INVITE_TO_COMMUNITY: number;
    INVITE_TO_IDEA: number;
    INVITE_TO_FRIEND: number;
    INVITE_TO_COMMUNITY_AND_GROUP_AS_ANON: number;
    checkIfColumnExists(columnName: string): boolean;
  };
  PointRevision: { defaultAttributesPublic: string[] };
  PostStatusChange: { defaultAttributesPublic: string[] };
  AcWatching: { watchCommunity(community: Community, user: User): void };
}
