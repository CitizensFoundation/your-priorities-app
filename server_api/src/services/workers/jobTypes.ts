import type {
  ActivityOptions,
  ClientActivityData,
} from "../models/activityTypes.js";
// Some existing producers send route parameters as decimal strings. Redis may
// still hold jobs produced by an older web process during a rolling release.
type Id = number | string;
export type QueuePriority = "now" | "critical" | "high" | "medium" | "low";
export type JobDone = (error?: unknown, result?: unknown) => void;

interface CollectionIds {
  domainId?: Id;
  communityId?: Id;
  groupId?: Id;
  postId?: Id;
  pointId?: Id;
}

interface ContentOperation extends CollectionIds {
  userId?: Id;
  anonymousUserId?: Id;
  communityName?: string;
  groupName?: string;
  postName?: string;
  includePoints?: boolean;
  resetCounters?: boolean;
  useNotification?: boolean;
  skipActivities?: boolean;
}

export interface DeletionJob extends ContentOperation {
  type:
    | "delete-point-content"
    | "delete-point-activities"
    | "delete-post-content"
    | "delete-post-activities"
    | "delete-group-content"
    | "delete-community-content"
    | "delete-user-content"
    | "delete-group-user-content"
    | "delete-community-user-content"
    | "delete-domain-user-content"
    | "delete-user-endorsements"
    | "move-user-endorsements"
    | `remove-many-${"group" | "community" | "domain"}-${"admins" | "users" | "users-and-delete-content"}`
    | "remove-many-group-promoters"
    | "remove-many-community-promoters";
  userIds?: Id[];
  fromUserId?: Id;
  toUserId?: Id;
  skipRecount?: boolean;
  doDeepGroupCounting?: boolean;
}

export interface AnonymizationJob extends ContentOperation {
  type:
    | "anonymize-post-content"
    | "anonymize-post-activities"
    | "anonymize-point-content"
    | "anonymize-point-activities"
    | "anonymize-group-content"
    | "anonymize-community-content"
    | "anonymize-user-content"
    | "notify-group-users"
    | "notify-community-users";
  delayMs?: number;
  skipNotification?: boolean;
}

export interface EmailJob {
  template: string;
  subject: string | { translateToken: string; contentName?: string };
  renderedHtml?: string;
  renderedText?: string;
  user: {
    id: number | null;
    email?: string | null;
    name?: string | null;
    default_locale?: string | null;
  };
  sender_name?: string;
  invite_link?: string;
  token?: string;
  domain?: {
    id?: number;
    name?: string;
    domain_name?: string;
    default_locale?: string | null;
  } | null;
  community?: {
    id?: number;
    name?: string;
    hostname?: string;
    default_locale?: string | null;
  } | null;
  group?: { id?: number; name?: string } | null;
  post?: {
    id: number;
    user_id?: number | null;
    name: string;
    description?: string;
  } | null;
  point?: {
    id: number;
    content: string;
    Post?: Pick<NonNullable<EmailJob["post"]>, "id"> | null;
    Group?: EmailJob["group"];
    Community?: EmailJob["community"];
    Domain?: EmailJob["domain"];
    User?: { name?: string | null } | null;
  } | null;
  activity?: { id: number; type: string };
  object?: object;
  moderation?: object;
  source?: string;
  isAutomated?: boolean;
  isAutomatedVision?: boolean;
  isReportingContent?: boolean;
  bulkStatusUpdateId?: Id;
  status_changed_to?: string | null;
  emailContents?: string;
  emailHeader?: string;
  emailFooter?: string;
  header?: string;
  content?: string;
  link?: string;
  skipHeaderAndFooter?: boolean;
}

export interface ReportJob {
  type:
    | "start-docx-report-generation"
    | "start-xls-report-generation"
    | "start-aoi-xls-report-generation"
    | "start-xls-users-community-report-generation"
    | "start-fraud-audit-report-generation";
  userId: number;
  jobId: number;
  exportType: string;
  fileEnding?: string;
  translateLanguage?: string;
  questionId?: Id;
  utmSource?: string;
  selectedFraudAuditId?: Id;
  groupId?: Id;
  communityId?: Id;
}

export interface ModerationJob extends CollectionIds {
  type:
    | "estimate-post-toxicity"
    | "estimate-point-toxicity"
    | "estimate-collection-toxicity"
    | "post-review-and-annotate-images"
    | "point-review-and-annotate-images"
    | "collection-review-and-annotate-images"
    | "perform-many-moderation-actions";
  userId?: Id;
  collectionId?: Id;
  collectionType?: string;
  actionType?: string;
  items?: object[];
}

export interface FraudJob {
  type: "delete-one-item" | "delete-items" | "delete-job" | "get-items";
  jobId: Id;
  collectionType?: string;
  selectedMethod?: string;
  userId?: Id;
  communityId?: Id;
}

export type TranscriptJob = {
  appLanguage?: string;
  browserLanguage?: string;
  transcriptRetryCount?: number;
} & (
  | { type: "create-audio-transcript"; audioId: Id }
  | { type: "create-video-transcript"; videoId: Id }
);

export type DelayedJob =
  | { type: "create-activity-from-app"; workData: ClientActivityData }
  | { type: "create-priority-activity"; workData: ActivityOptions }
  | { type: "recount-group-folder"; groupId: Id };

export interface BulkStatusJob {
  bulkStatusUpdateId: Id;
  verifyMode?: boolean;
}

export interface JobPayloads {
  "send-one-email": EmailJob;
  // Older bulk updates are sent to delivery. Keep the wire format explicit.
  "process-notification-delivery": { id: Id } | BulkStatusJob;
  "process-activity": { id: Id; postApproval?: boolean };
  "delayed-job": DelayedJob;
  "process-notification-news-feed": { id: Id };
  "process-bulk-status-update": BulkStatusJob;
  "process-deletion": DeletionJob;
  "process-anonymization": AnonymizationJob;
  "process-voice-to-text": TranscriptJob;
  "process-moderation": ModerationJob;
  "process-similarities": CollectionIds & { type: "update-collection" };
  "process-fraud-action": FraudJob;
  "process-reports": ReportJob;
  "process-marketing": { type: "send-campaign"; campaignId: Id; jobId: Id };
  "process-generative-ai": YpGenerativeAiWorkPackageData;
}

export type JobName = keyof JobPayloads;
