import type { DbId, Done } from "../../models/methods.js";
import type {
  AcActivity,
  AcNotification,
  User,
} from "../../models/instances.js";

export interface ActivityOptions {
  type: string;
  subType?: string | null;
  userId?: DbId | null;
  communityId?: DbId | null;
  domainId?: DbId | null;
  groupId?: DbId | null;
  imageId?: DbId | null;
  pointId?: DbId | null;
  postId?: DbId | null;
  pointQualityId?: DbId | null;
  postStatusChangeId?: DbId | null;
  endorsementId?: DbId | null;
  ratingId?: DbId | null;
  actor?: Record<string, unknown>;
  context?: Record<string, unknown> | null;
  object?: Record<string, unknown>;
  access?: number;
}

interface InviteActivity {
  user_id: number | null;
  sender_user_id: number;
  community_id?: number | null;
  domain_id?: number | null;
  group_id?: number | null;
  invite_id: number;
  email?: string;
  token: string;
  sender_name?: string;
  invite_type?: number;
  invite_link?: string;
}

export interface ActivityMethods {
  ACCESS_PUBLIC: number;
  ACCESS_COMMUNITY: number;
  ACCESS_GROUP: number;
  ACCESS_PRIVATE: number;
  setOrganizationUsersForActivities(activities: AcActivity[], done: Done): void;
  createActivity(options: ActivityOptions, done: Done): void;
  createPasswordRecovery(
    user: User,
    domain: { id: number },
    community: { id: number | null } | null | undefined,
    token: string,
    done: Done,
  ): void;
  inviteCreated(options: InviteActivity, done: Done): void;
}

export interface NotificationRecipient {
  id: number | null;
  last_login_at?: Date | null;
}

export interface NotificationMethods {
  METHOD_MUTED: number;
  METHOD_BROWSER: number;
  METHOD_EMAIL: number;
  METHOD_PUSH: number;
  METHOD_SMS: number;
  FREQUENCY_AS_IT_HAPPENS: number;
  FREQUENCY_HOURLY: number;
  FREQUENCY_DAILY: number;
  FREQUENCY_WEEKLY: number;
  FREQUENCY_BI_WEEKLY: number;
  FREQUENCY_MONTHLY: number;
  ENDORSEMENT_GROUPING_TTL: number;
  processNotification(
    notification: AcNotification,
    user: NotificationRecipient,
    activity: AcActivity,
    done?: Done,
  ): void;
  createReportNotifications(
    user: NotificationRecipient,
    activity: AcActivity,
    done: Done,
  ): void;
  createNotificationFromActivity(
    user: NotificationRecipient | DbId | null,
    activity: AcActivity,
    type: string,
    setting: string,
    priority: number,
    done: Done,
  ): void;
}

export interface ClientActivityData {
  domainId?: DbId | null;
  communityId?: DbId | null;
  groupId?: DbId | null;
  userId?: DbId | null;
  postId?: DbId | null;
  pointId?: DbId | null;
  body: {
    type: string;
    object?: string | Record<string, unknown>;
    actor?: unknown;
    target?: unknown;
    path_name?: string;
    context?: unknown;
    event_time?: string | number;
    sessionId?: string;
    user_agent?: string;
    userLocale?: string;
    userAutoTranslate?: boolean | string;
    server_timestamp?: number;
    url?: string;
    screen_width?: string | number;
    referrer?: string;
    ipAddress?: string;
    useTypeNameUnchanged?: boolean;
    originalQueryString?: string;
    props?: unknown;
  };
}
