import type { AttachedVideo, VideoOwner } from "./contentVideos.js";
import type { WithAuthor } from "./organizationUsers.js";
import type { TranslationMethods } from "../services/models/translation/types.js";
import type {
  MediaInstance,
  MediaMethods,
  VideoMethods,
} from "./media/types.js";
import type { NewsInput, CommentInput } from "./pointWriting.js";
import type { IdentityMethods, PasswordCallback } from "./userIdentity.js";
import type { ModelRegistry } from "./types.js";
import type { Transaction } from "sequelize";
import type {
  ActivityMethods,
  NotificationMethods,
} from "../services/models/activityTypes.js";
import type { Response, NextFunction } from "express";
import type {
  Audio,
  Post,
  Point,
  Video,
  Group,
  Domain,
  Page,
  User,
  Community,
  AcList,
  AcBackgroundJob,
} from "./instances.js";
import type { LoginProvider, YpRequest } from "../httpTypes.js";
import type { ImageVariant } from "../utils/multerSharpS3Compat.js";
import type { Attributes } from "./attributes.js";
import type { BulkConfig } from "./documents.js";
export type Done<T = void> = (error?: unknown, result?: T) => void;
export type DbId = string | number;
export type ContributionGroup = Pick<
  Group,
  | "community_id"
  | "user_id"
  | "access"
  | "configuration"
  | "getCommunity"
  | "hasGroupUsers"
  | "hasGroupAdmins"
>;
export type ReportContext = Pick<YpRequest, "user" | "disableNotification">;

export interface ImageSelection {
  deleteHeaderImage?: string;
  uploadedIconImageId?: DbId;
  uploadedLogoImageId?: DbId;
  uploadedHeaderImageId?: DbId;
  uploadedProfileImageId?: DbId;
}

export interface AccessForm {
  public?: unknown;
  secret?: unknown;
  closed?: unknown;
  open_to_community?: unknown;
}
export interface CollectionAccess {
  ACCESS_PUBLIC: number;
  ACCESS_CLOSED: number;
  ACCESS_SECRET: number;
  convertAccessFromRadioButtons(body: AccessForm): number;
}
type CollectionImages = {
  setupHeaderImage(body: ImageSelection, done: Done): void;
  setupLogoImage(body: ImageSelection, done: Done): void;
  setupImages(body: ImageSelection, done: Done): void;
};
export type Counter = Extract<keyof Attributes["Domain"], `counter_${string}`>;
type CollectionCounters<Column extends Counter = Counter> = {
  updateAllExternalCounters(
    req: YpRequest,
    direction: "up" | "down",
    column: Column,
    done: Done,
    transaction?: Transaction,
  ): void;
};
type PageFilter = Partial<Attributes["Page"]>;
type PageWrite = (req: YpRequest, options: PageFilter, done: Done) => void;
type PageRead = (
  req: YpRequest,
  options: PageFilter,
  done: Done<Page[]>,
) => void;

type PostCounter = Extract<
  Counter,
  keyof Attributes["Group"] & keyof Attributes["Community"]
>;
// A projected instance may only summarize fields it actually loaded.
type Summary<T> = (this: T) => T;

export interface InstanceMethods {
  Audio: MediaInstance<Audio>;
  Video: MediaInstance<Video>;
  Post: CollectionCounters<PostCounter> & {
    simple: Summary<Pick<Post, "id" | "name">>;
    setupModerationData(): void;
    report(req: ReportContext | null, source: string, done: Done): void;
    updateAllExternalCountersBy(
      req: YpRequest,
      direction: "up" | "down",
      column: PostCounter,
      amount: number | null,
      done: Done,
      transaction?: Transaction,
    ): void;
    setupHeaderImage(
      body: ImageSelection,
      done: Done,
      transaction?: Transaction,
    ): void;
    setupImages(
      body: ImageSelection,
      done: Done,
      transaction?: Transaction,
    ): void;
    getImageFormatUrl(formatId: number): string | undefined;
    setupAfterSave(
      req: YpRequest,
      res: Response,
      done: Done,
      transaction?: Transaction,
    ): void;
  };
  Point: {
    setupModerationData(): void;
    report(
      req: ReportContext | null,
      source: string,
      post:
        | {
            id: number;
            Group?: {
              id: number;
              Community?: { id: number; Domain?: { id: number } | null } | null;
            } | null;
          }
        | null
        | undefined,
      done: Done,
    ): void;
  };
  User: {
    simple: Summary<Pick<User, "id" | "name" | "email">>;
    setLocale(
      this: Pick<User, "default_locale">,
      i18n: import("i18next").i18n,
      domain: Pick<Domain, "default_locale">,
      community: Pick<Community, "default_locale"> | null | undefined,
      done: Done,
    ): void;
    setupProfileImage(body: ImageSelection, done: Done): void;
    setupHeaderImage(body: ImageSelection, done: Done): void;
    setupImages(body: ImageSelection, done: Done): void;
    createPasswordHash(password: string): void;
    validatePassword(
      this: Pick<
        User,
        "id" | "encrypted_password" | "legacy_passwords_disabled"
      >,
      password: string,
      done: PasswordCallback,
      transaction?: Transaction,
    ): void;
  };
  Group: CollectionCounters<Extract<Counter, keyof Attributes["Community"]>> & {
    CommunityLink?: Community;
    simple: Summary<Pick<Group, "id" | "name">>;
    getImageFormatUrl(formatId: number): string | undefined;
    setupLogoImage(req: YpRequest, done: Done): void;
    setupHeaderImage(req: YpRequest, done: Done): void;
    setupHtmlMedia(req: YpRequest, groupId: DbId, done: Done): Promise<void>;
    setupImages(req: YpRequest, groupId: DbId, done: Done): void;
    setupModerationData(): void;
    report(req: ReportContext | null, source: string, done: Done): void;
  };
  Domain: CollectionImages & {
    simple: Summary<Pick<Domain, "id" | "name" | "domain_name">>;
    ensureApiKeySetup(): void;
    getImageFormatUrl(formatId: number): string | undefined;
  };
  Community: CollectionImages &
    CollectionCounters & {
      simple: Summary<Pick<Community, "id" | "name" | "hostname">>;
      getImageFormatUrl(formatId: number): string | undefined;
      setupModerationData(): void;
      report(req: ReportContext | null, source: string, done: Done): void;
    };
  Organization: CollectionImages &
    CollectionCounters & {
      simple: Summary<Pick<Attributes["Organization"], "id" | "name">>;
    };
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
  AcTranslationCache: TranslationMethods;
  Audio: MediaMethods<Audio>;
  Video: VideoMethods;
  Image: {
    createFormatsFromSharpFile(file: Express.Multer.File): string[];
    createFormatsFromVersions(versions: { url: string }[]): string[];
    removeImageFromCollection(
      req: YpRequest,
      res: Response,
    ): Promise<Response | undefined>;
    getSharpGalleryVersions(itemType?: unknown): ImageVariant[];
    getSharpVersions(itemType?: unknown): ImageVariant[];
  };
  Organization: CollectionAccess;
  Page: {
    getPagesForAdmin: PageRead;
    getPages: PageRead;
    newPage: PageWrite;
    updatePageWeight: PageWrite;
    updatePageLocale: PageWrite;
    publishPage: PageWrite;
    unPublishPage: PageWrite;
    deletePage: PageWrite;
  };
  AcList: {
    getList(
      groupId: DbId,
      done: Done<[AcList, boolean]>,
      actorId?: number,
    ): void;
    addListUsers(
      listId: DbId,
      body: { listUsersEntries: { sms: string }[] },
      done: Done,
    ): Promise<void>;
  };
  AcCampaign: {
    updateCampaignAndUser(
      parameters: { yu: DbId; yc: DbId; groupId?: DbId },
      key: "openCount" | "completeCount",
      done: Done,
    ): Promise<void>;
    sendCampaign(campaignId: DbId, done: Done): Promise<void>;
    getSendStatus(
      jobId: DbId,
      done: Done<Pick<
        AcBackgroundJob,
        "id" | "progress" | "error" | "data"
      > | null>,
      scope?: { groupId: number; userId: number },
    ): void;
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
    CONTENT_IDEA: number;
    CONTENT_STORY: number;
    CONTENT_NEWSFEED: number;
    CONTENT_PERSON: number;
    CONTENT_BLOG: number;
    CONTENT_QUESTION: number;
    CONTENT_SURVEY: number;
    CONTENT_AGENT_CONVERSATION: number;
    setOrganizationUsersForPosts(posts: WithAuthor[], done: Done): void;
    setVideosForPosts(posts: VideoOwner[], done: Done): void;
    getVideosForPosts(ids: DbId[], done: Done<AttachedVideo[]>): void;
    addVideosToAllPosts(posts: VideoOwner[], videos: AttachedVideo[]): void;
    addVideosToAllActivityPosts(
      activities: { Post?: VideoOwner | null }[],
      videos: AttachedVideo[],
    ): void;
    search(
      query: string,
      groupId: DbId,
      modelCategory?: ModelRegistry["Category"],
    ): Promise<
      Pick<Post, "id" | "name" | "description" | "status" | "group_id">[]
    >;
    addFullTextIndex(): Promise<void>;
    getSearchVector(): string;
  };
  Point: {
    CONTENT_DEBATE: number;
    CONTENT_NEWS_STORY: number;
    CONTENT_COMMENT: number;
    setOrganizationUsersForPoints(points: WithAuthor[], done: Done): void;
    setVideosForPoints(points: VideoOwner[], done: Done): void;
    getVideosForPoints(ids: DbId[], done: Done<AttachedVideo[]>): void;
    addVideosToAllActivityPoints(
      activities: { Point?: VideoOwner | null }[],
      videos: AttachedVideo[],
    ): void;
    createComment(req: YpRequest, input: CommentInput, done: Done): void;
    createNewsStory(req: YpRequest, input: NewsInput, done: Done<Point>): void;
  };
  Domain: {
    getLoginProviders(
      req: YpRequest,
      domain: Domain,
      done: Done<LoginProvider[]>,
    ): void;
    getLoginHosts(domain: Domain, done: Done<string[]>): void;
    setYpDomain(req: YpRequest, res: Response, next: NextFunction): void;
    extractDomain(url: string): string;
    extractHost(url: string): string | null;
    isIpAddress(domain: string): boolean;
    ACCESS_PUBLIC: number;
    ACCESS_CLOSED: number;
    ACCESS_SECRET: number;
  };
  Community: CollectionAccess & {
    setYpCommunity(req: YpRequest, res: Response, next: NextFunction): void;
    addVideosToCommunity(community: VideoOwner, done: Done): void;
  };
  Group: CollectionAccess & {
    masterGroupIncludes: typeof import("./group.js").masterGroupIncludes;
    addVideosAndCommunityLinksToGroups(
      groups: (Pick<Group, "id" | "configuration"> & { dataValues?: object })[],
      done: Done,
    ): void;
    addUserToGroupIfNeeded(
      groupId: DbId,
      req: Pick<YpRequest, "user"> & { ypDomain: Pick<Domain, "id"> },
      done: Done,
      transaction?: Transaction,
      canJoin?: (
        group: ContributionGroup,
        transaction: Transaction,
      ) => Promise<boolean>,
    ): void;
    ACCESS_PUBLIC: number;
    ACCESS_CLOSED: number;
    ACCESS_SECRET: number;
    ACCESS_OPEN_TO_COMMUNITY: number;
  };
  User: IdentityMethods & {
    getUserWithAll(
      userId: DbId,
      done: Done<Pick<
        User,
        | "id"
        | "name"
        | "email"
        | "profile_data"
        | "notifications_settings"
        | "default_locale"
      > | null>,
    ): void;
  };
  AcActivity: ActivityMethods;
  AcNotification: NotificationMethods & {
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
  AcWatching: { watchCommunity(community: Community, user: User): void };
}
