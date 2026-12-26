import type { TranslationMethods } from "../services/models/translation/types.js";
import type { Audio } from "./instances.js";
import type {
  MediaInstance,
  MediaMethods,
  VideoMethods,
} from "./media/types.js";
import type { Post, Point, Video, AcActivity } from "./instances.js";
import type { NewsInput, CommentInput } from "./pointWriting.js";
import type { IdentityMethods, PasswordCallback } from "./userIdentity.js";
import type { ModelRegistry } from "./types.js";
import type { Group } from "./instances.js";
import type { IncludeOptions, Transaction } from "sequelize";
import type {
  ActivityMethods,
  NotificationMethods,
} from "../services/models/activityTypes.js";
import type { LoginProvider } from "../httpTypes.js";
import type { Domain } from "./instances.js";
import type { Response, NextFunction } from "express";
import type { YpRequest } from "../httpTypes.js";
import type { ImageVariant } from "../utils/multerSharpS3Compat.js";
import type { Attributes } from "./attributes.js";
import type { Page } from "./instances.js";
import type { BulkConfig } from "./documents.js";
import type { User, Community, AcList, AcBackgroundJob } from "./instances.js";
export type Done<T = void> = (error?: unknown, result?: T) => void;
export type DbId = string | number;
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
export interface InstanceMethods {
  Audio: MediaInstance<Audio>;
  Video: MediaInstance<Video>;
  Post: CollectionCounters<PostCounter> & {
    simple(): Pick<Post, "id" | "name">;
    setupModerationData(): void;
    report(req: ReportContext | null, source: string, done: Done): void;
    updateAllExternalCountersBy(
      req: YpRequest,
      direction: "up" | "down",
      column: PostCounter,
      amount: number | null,
      done: Done,
    ): void;
    setupHeaderImage(body: ImageSelection, done: Done): void;
    setupImages(body: ImageSelection, done: Done): void;
    getImageFormatUrl(formatId: number): string | undefined;
    setupAfterSave(req: YpRequest, res: Response, done: Done): void;
  };
  Point: {
    setupModerationData(): void;
    report(
      req: ReportContext | null,
      source: string,
      post: Post | null | undefined,
      done: Done,
    ): void;
  };
  User: {
    simple(): Pick<User, "id" | "name" | "email">;
    setLocale(
      i18n: import("i18next").i18n,
      domain: Pick<Domain, "default_locale">,
      community: Pick<Community, "default_locale"> | null | undefined,
      done: Done,
    ): void;
    setupProfileImage(body: ImageSelection, done: Done): void;
    setupHeaderImage(body: ImageSelection, done: Done): void;
    setupImages(body: ImageSelection, done: Done): void;
    createPasswordHash(password: string): void;
    validatePassword(password: string, done: PasswordCallback): void;
  };
  Group: CollectionCounters<Extract<Counter, keyof Attributes["Community"]>> & {
    CommunityLink?: Community;
    simple(): { id: number; name: string };
    getImageFormatUrl(formatId: number): string | undefined;
    setupLogoImage(req: YpRequest, done: Done): void;
    setupHeaderImage(req: YpRequest, done: Done): void;
    setupHtmlMedia(req: YpRequest, groupId: DbId, done: Done): Promise<void>;
    setupImages(req: YpRequest, groupId: DbId, done: Done): void;
    setupModerationData(): void;
    report(req: ReportContext | null, source: string, done: Done): void;
  };
  Domain: CollectionImages & {
    simple(): { id: number; name: string; domain_name: string };
    ensureApiKeySetup(): void;
    getImageFormatUrl(formatId: number): string | undefined;
  };
  Community: CollectionImages &
    CollectionCounters & {
      simple(): { id: number; name: string; hostname: string };
      getImageFormatUrl(formatId: number): string | undefined;
      setupModerationData(): void;
      report(req: ReportContext | null, source: string, done: Done): void;
    };
  Organization: CollectionImages &
    CollectionCounters & {
      simple(): { id: number; name: string; hostname?: string };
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
    defaultAttributesPublic: string[];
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
      done: Done<AcBackgroundJob | null>,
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
    defaultAttributesPublic: string[];
    CONTENT_IDEA: number;
    CONTENT_STORY: number;
    CONTENT_NEWSFEED: number;
    CONTENT_PERSON: number;
    CONTENT_BLOG: number;
    CONTENT_QUESTION: number;
    CONTENT_SURVEY: number;
    CONTENT_AGENT_CONVERSATION: number;
    setOrganizationUsersForPosts(posts: Post[], done: Done): void;
    setVideosForPosts(posts: Post[], done: Done): void;
    getVideosForPosts(ids: DbId[], done: Done<Video[]>): void;
    addVideosToAllPosts(posts: Post[], videos: Video[]): void;
    addVideosToAllActivityPosts(
      activities: AcActivity[],
      videos: Video[],
    ): void;
    search(
      query: string,
      groupId: DbId,
      modelCategory?: ModelRegistry["Category"],
    ): Promise<Post[]>;
    addFullTextIndex(): Promise<void>;
    getSearchVector(): string;
  };
  Point: {
    defaultAttributesPublic: string[];
    CONTENT_DEBATE: number;
    CONTENT_NEWS_STORY: number;
    CONTENT_COMMENT: number;
    setOrganizationUsersForPoints(points: Point[], done: Done): void;
    setVideosForPoints(points: Point[], done: Done): void;
    getVideosForPoints(ids: DbId[], done: Done<Video[]>): void;
    addVideosToAllActivityPoints(
      activities: AcActivity[],
      videos: Video[],
    ): void;
    createComment(req: YpRequest, input: CommentInput, done: Done): void;
    createNewsStory(req: YpRequest, input: NewsInput, done: Done<Point>): void;
  };
  Domain: {
    defaultAttributesPublic: string[];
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
    defaultAttributesPublic: string[];
    setYpCommunity(req: YpRequest, res: Response, next: NextFunction): void;
    addVideosToCommunity(community: Community, done: Done): void;
  };
  Group: CollectionAccess & {
    masterGroupIncludes(models: ModelRegistry): IncludeOptions[];
    addVideosAndCommunityLinksToGroups(groups: Group[], done: Done): void;
    addUserToGroupIfNeeded(
      groupId: DbId,
      req: Pick<YpRequest, "user" | "ypDomain">,
      done: Done,
      transaction?: Transaction,
    ): void;
    defaultAttributesPublic: string[];
    ACCESS_PUBLIC: number;
    ACCESS_CLOSED: number;
    ACCESS_SECRET: number;
    ACCESS_OPEN_TO_COMMUNITY: number;
  };
  User: IdentityMethods & {
    getUserWithAll(userId: DbId, done: Done<User | null>): void;
    defaultAttributesWithSocialMedia: string[];
    defaultAttributesWithSocialMediaPublic: string[];
    defaultAttributesWithSocialMediaPublicAndEmail: string[];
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
  PointRevision: { defaultAttributesPublic: string[] };
  PostStatusChange: { defaultAttributesPublic: string[] };
  AcWatching: { watchCommunity(community: Community, user: User): void };
}
