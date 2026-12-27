import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import {
  LitVirtualizer,
  RangeChangedEvent,
} from "@lit-labs/virtualizer";
import { virtualList } from "../common/virtualizer.js";

import "@material/web/button/text-button.js";
import "@material/web/icon/icon.js";
import "@material/web/iconbutton/icon-button.js";

import "../yp-user/yp-user-info.js";

import "../common/languages/yp-language-selector.js";

import "./ac-notification-list-post.js";
import "./ac-notification-list-point.js";
import "./ac-notification-list-general-item.js";

import { YpFormattingHelpers } from "../common/YpFormattingHelpers.js";
import { YpBaseElementWithLogin } from "../common/yp-base-element-with-login.js";
import { AcNotificationToast } from "./ac-notification-toast.js";
import { YpUserEdit } from "../yp-user/yp-user-edit.js";
import { YpConfirmationDialog } from "../yp-dialog-container/yp-confirmation-dialog.js";

@customElement("ac-notification-list")
export class AcNotificationList extends YpBaseElementWithLogin {
  @property({ type: Array })
  notifications: Array<AcNotificationData> | undefined;

  @property({ type: Number })
  notificationGetTTL = 5000;

  @property({ type: Object })
  oldestProcessedNotificationAt: Date | undefined;

  @property({ type: Object })
  latestProcessedNotificationAt: Date | undefined;

  @property({ type: String })
  url = "/api/notifications";

  @property({ type: Object })
  user: YpUserData | undefined;

  @property({ type: Boolean })
  firstReponse = false;

  timer: ReturnType<typeof setTimeout> | undefined;

  @property({ type: Number })
  unViewedCount = 0;

  @property({ type: Boolean })
  moreToLoad = false;

  @property({ type: Boolean })
  loadingMoreData = false;

  @property({ type: Boolean })
  opened = false;

  @property({ type: String })
  route: string | undefined;

  lastFetchStartedAt: number | undefined;

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);

    if (changedProperties.has("user")) {
      this._userChanged();
    }

    if (changedProperties.has("opened")) {
      this._openedChanged();
    }

    if (changedProperties.has("loggedInUser")) {
      this._loggedInUserChanged();
    }
  }

  static override get styles() {
    return [
      super.styles,
      css`
        lit-virtualizer {
          flex: 1 1 auto;
          width: 100%;
          min-width: 0;
          min-height: 0;
        }

        p {
          text-align: left;
        }

        .notificationItem {
          display: block;
          box-sizing: border-box;
          width: 100%;
          padding: 0 12px 10px;
        }

        .unViewedCount {
          align-items: flex-start;
          box-sizing: border-box;
          width: calc(100% - 24px);
          margin: 10px 12px 4px;
          padding: 10px 12px;
          border-radius: 8px;
          background: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
          font-size: 14px;
        }

        .unViewedCount md-text-button {
          align-self: flex-start;
          margin-top: 2px;
          --md-text-button-label-text-color: var(
            --md-sys-color-on-primary-container
          );
        }

        [hidden] {
          display: none !important;
        }

        #material {
          z-index: 300;
          margin: 0 !important;
          padding: 0 0 12px;
          width: 100%;
          min-width: 0;
          height: 100dvh;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          overflow-x: hidden;
          overscroll-behavior: contain;
          -webkit-overflow-scrolling: touch;
          background:
            linear-gradient(
              180deg,
              var(--md-sys-color-surface-container-highest),
              var(--md-sys-color-surface-container-low) 42%,
              var(--md-sys-color-surface-container)
            );
          color: var(--md-sys-color-on-surface);
        }

        .notificationHeader {
          position: sticky;
          top: 0;
          z-index: 1;
          box-sizing: border-box;
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          min-height: 64px;
          padding: 22px 18px 14px;
          border-bottom: 1px solid
            color-mix(in srgb, var(--md-sys-color-outline) 26%, transparent);
          background: color-mix(
            in srgb,
            var(--md-sys-color-surface-container-highest) 88%,
            transparent
          );
          font-size: 24px;
          font-weight: 700;
          letter-spacing: 0;
          backdrop-filter: blur(12px);
        }

        .headerTitle {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .closeButton {
          flex: 0 0 auto;
          margin-left: 8px;
          color: var(--md-sys-color-on-surface);
          --md-icon-button-icon-size: 26px;
        }

        #notificationsList {
          width: 100% !important;
          overflow: hidden;
        }

        :focus {
        }

        .overflowSettings {
          overflow-x: hidden;
          width: 100%;
          max-width: 100%;
        }

        yp-language-selector {
          margin: 16px;
        }

        .themeSelection {
          margin-top: 16px;
        }
      `,
    ];
  }

  renderNotification(notification: AcNotificationData) {
    switch (notification.type) {
      case "postNotification":
      case "notification.post.new":
      case "notification.post.endorsement":
        return html`
          <ac-notification-list-post
            class="notificationItem"
            .notification="${notification}"
          ></ac-notification-list-post>
        `;
      case "pointNotification":
      case "notification.point.new":
      case "notification.point.quality":
        return html`
          <ac-notification-list-point
            class="notificationItem"
            .notification="${notification}"
          ></ac-notification-list-point>
        `;
      case "notification.post.status.change":
        return html`
          <ac-notification-list-post
            class="notificationItem"
            .notification="${notification}"
          ></ac-notification-list-post>
        `;
      case "notification.point.newsStory":
        return html`
          <ac-notification-list-general-item
            class="notificationItem"
            icon="face"
            .notification="${notification}"
            .shortText="${notification.AcActivities[0].Point!.content}"
          >
          </ac-notification-list-general-item>
        `;
      case "notification.point.comment":
        return html`
          <ac-notification-list-general-item
            class="notificationItem"
            icon="chat_bubble_outline"
            .notification="${notification}"
            .shortText="${notification.AcActivities[0].Point!.content}"
          ></ac-notification-list-general-item>
        `;
      case "notification.generalUserNotification":
        return html`
          <ac-notification-list-general-item
            class="notificationItem"
            icon="language"
            .notification="${notification}"
            .shortText="${this._getNotificationTypeAndName(
              notification.AcActivities[0].object?.type,
              notification.AcActivities[0].object?.name
            )}"
          ></ac-notification-list-general-item>
        `;
      default:
        return html``;
    }
  }

  override render() {
    return html`
      <div id="material" class="overflowSettings">
        ${this.loggedInUser
          ? html`
              <div
                class="notificationHeader"
              >
                <div class="headerTitle">${this.t("notifications")}</div>
                <md-icon-button
                  class="closeButton"
                  @click="${this._closeNotificationList}"
                  aria-label="${this.t("close")}"
                >
                  <md-icon>close</md-icon>
                </md-icon-button>
              </div>
              <div
                ?hidden="${!this.unViewedCount}"
                class="unViewedCount layout vertical center-center"
              >
                <div>${this.unViewedCount} ${this.t("unviewed")}</div>
                <md-text-button
                  @click="${this._markAllAsViewed}"
                  aria-label="${this.t("notificationMarkAllViewed")}"
                >${this.t("notificationMarkAllViewed")}</md-text-button>
              </div>

              ${this.notifications
                ? html`
                    <lit-virtualizer
                      scroller
                      ${virtualList(this.notifications, this.renderNotification.bind(this))}
                      id="activitiesList"
                      scrollOffset="300"
                      @rangeChanged=${this.scrollEvent}
                    ></lit-virtualizer>
                  `
                : nothing}
            `
          : html``}
      </div>
    `;
  }

  _closeNotificationList() {
    this.fire("yp-close-notification-list");
  }

  scrollEvent(event: RangeChangedEvent) {
    //TODO: Check this logic

    if (
      this.notifications &&
      this.moreToLoad &&
      !this.loadingMoreData &&
      event.last != -1 &&
      event.last < this.notifications.length &&
      event.last + 5 >= this.notifications.length
    ) {
      this._loadMoreData();
    }
  }

  get notificationsLength() {
    if (this.notifications) {
      return this.notifications.length;
    } else {
      return 0;
    }
  }

  _openedChanged() {
    if (this.opened) {
      setTimeout(() => {
        this.markCurrentAsViewed();
      }, 25);
    }
  }

  _getNotificationTypeAndName(
    theType: string | undefined,
    name: string | undefined
  ) {
    return theType ? this.t(theType) + " " + (name ? name : "") : "";
  }

  _clearScrollThreshold() {
    //TODO: See if this is needed
    //this.$$('#threshold').clearTriggers();
  }

  _markAllAsViewed() {
    window.appDialogs.getDialogAsync(
      "confirmationDialog",
      (dialog: YpConfirmationDialog) => {
        dialog.open(
          this.t("notificationConfirmMarkAllViewed"),
          this._reallyMarkAllAsViewed.bind(this)
        );
      }
    );
  }

  async _reallyMarkAllAsViewed() {
    const userId = window.appUser?.user?.id;
    const saved = await window.serverApi.setNotificationsAllAsViewed().catch(() => null);
    if (window.appUser?.user?.id !== userId) return;
    if (saved !== true) {
      this.reportWriteFailure();
      return;
    }
    this._handleUnViewedCount(0);
    this._setAllLocalCurrentAsViewed();
  }

  _handleUnViewedCount(unViewedCount: number) {
    this.unViewedCount = unViewedCount;
    this.fire("yp-set-number-of-un-viewed-notifications", {
      count: unViewedCount,
    });
  }

  markCurrentAsViewed() {
    this._markAsViewed(this.notifications!);
  }

  _markAsViewed(notifications: Array<AcNotificationData>) {
    const marked: Array<number> = [];
    if (notifications) {
      notifications.forEach(function (notification) {
        if (!notification.viewed) {
          marked.push(notification.id);
        }
      });
    }
    if (marked.length > 0) {
      this._setAsViewed({ viewedIds: marked });
    }
  }

  async _setAsViewed(body: { viewedIds: Array<number> }) {
    const userId = window.appUser?.user?.id;
    const result: AcNotificationsSetAsViewedResponse | null =
      await window.serverApi.setNotificationsAsViewed(body).catch(() => null);
    // This runs automatically as items become visible. Keep unread state on failure.
    if (window.appUser?.user?.id !== userId || !Array.isArray(result?.viewedIds) ||
        !Number.isInteger(result.unViewedCount)) return;
    this._handleUnViewedCount(result.unViewedCount);
    const viewedIds = result.viewedIds;
    if (this.notifications) {
      this.notifications.forEach((notification, index, theArray) => {
        if (viewedIds.indexOf(notification.id) > -1) {
          theArray[index].viewed = true;
        }
      });
    }
  }

  _setAllLocalCurrentAsViewed() {
    if (this.notifications) {
      this.notifications.forEach(function (notification, index, theArray) {
        theArray[index].viewed = true;
      });
    }
  }

  //TODO: Add a way to detect an error through the Fetch API so we can implement this
  _newNotificationsError(event: CustomEvent) {
    console.error("Error in getting new notifications");
    if (navigator.onLine) {
      this.cancelTimer();
    } else {
      this._startTimer();
    }

    if (event.detail && event.detail.status && event.detail.status == 401) {
      window.appUser.checkLogin();
    }
  }

  async _getNotifications(
    options: AcNotificationsDateFetchOptions | undefined = undefined
  ) {
    let url = this.url;

    if (options && options.oldestProcessedNotificationAt) {
      url += "?beforeDate=" + options.oldestProcessedNotificationAt;
    } else if (options && options.latestProcessedNotificationAt) {
      url += "?afterDate=" + options.latestProcessedNotificationAt;
    }
    return (await window.serverApi.getAcNotifications(
      url
    )) as AcNotificationsResponse;
  }

  _processNotifications(notificationsResponse: AcNotificationsResponse) {
    if (notificationsResponse.oldestProcessedNotificationAt) {
      this.oldestProcessedNotificationAt =
        notificationsResponse.oldestProcessedNotificationAt;
    }

    if (!this.notifications) {
      this.notifications = notificationsResponse.notifications;
    } else {
      notificationsResponse.notifications.forEach((notification) => {
        this.notifications?.push(notification);
      });
    }

    this._finalizeAfterResponse(notificationsResponse.notifications);

    if (this.firstReponse) {
      this.firstReponse = false;
      this.loadNewData();
    } else {
      if (this.opened) {
        this._markAsViewed(notificationsResponse.notifications);
      }
    }

    this._handleUnViewedCount(notificationsResponse.unViewedCount);
  }

  async _userChanged() {
    if (this.loggedInUser) {
      this._processNotifications(await this._getNotifications());
    } else {
      this.cancelTimer();
    }
  }

  _loggedInUserChanged() {
    if (!this.loggedInUser) {
      this.cancelTimer();
    }
  }

  cancelTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  _notificationType(notification: AcNotificationData, type: string) {
    if (notification.type == type) {
      return true;
    } else if (type == "postNotification") {
      return (
        ["notification.post.new", "notification.post.endorsement"].indexOf(
          notification.type
        ) > -1
      );
    } else if (type == "pointNotification") {
      return (
        ["notification.point.new", "notification.point.quality"].indexOf(
          notification.type
        ) > -1
      );
    } else if (type == "system") {
      return false;
    } else {
      return false;
    }
  }

  _startTimer() {
    this.cancelTimer();
    if (this.loggedInUser) {
      this.timer = setTimeout(() => {
        this.loadNewData();
        this.lastFetchStartedAt = Date.now();
      }, this.notificationGetTTL);
    }
  }

  _sendReloadPointsEvents(notifications: Array<AcNotificationData>) {
    notifications.forEach((notification) => {
      if (notification.type == "notification.point.new") {
        const activityUser = notification.AcActivities[0].User;
        if (
          window.appUser.user &&
          activityUser &&
          window.appUser.user.id != activityUser.id
        ) {
          this.fireGlobal("yp-update-points-for-post", {
            postId: notification.AcActivities[0].Post!.id,
          });
        }
      }
    });
  }

  _loadNewNotificationsResponse(
    notificationsResponse: AcNotificationsResponse
  ) {
    const notifications = notificationsResponse.notifications;

    notifications.forEach((notification) => {
      this._removeOldIfExists(notification);
      if (notification.type == "notification.point.new") {
        // ...
      }
    });

    notifications.forEach((notification) => {
      this.notifications?.unshift(notification);
    });

    this._finalizeAfterResponse(notifications);

    this._startTimer();

    this._displayToast(notifications);
    this._sendReloadPointsEvents(notifications);

    if (this.opened) {
      this._markAsViewed(notifications);
    }

    this._handleUnViewedCount(notificationsResponse.unViewedCount);

    //TODO: See if we need to do this
    //this.$$("#list").fire("iron-resize");

    if (this.lastFetchStartedAt) {
      const duration = Date.now() - this.lastFetchStartedAt;
      if (duration > 1000) {
        console.warn("Setting notificationGetTTL = 60000");
        this.notificationGetTTL = 60000;
      } else if (duration > 10000) {
        console.warn("Setting notificationGetTTL = 60000*5");
        this.notificationGetTTL = 60000 * 5;
      }
    }
  }

  _removeOldIfExists(notification: AcNotificationData) {
    this.notifications!.forEach((oldNotification, index) => {
      if (oldNotification.id == notification.id) {
        this.notifications?.splice(index, 1);
      }
    });
  }

  _getNotificationText(notification: AcNotificationData) {
    let ideaName, object;
    if (notification.AcActivities[0].Post) {
      ideaName =
        YpFormattingHelpers.truncate(
          notification.AcActivities[0].Post.name,
          30
        ) + ": ";
    }
    if (notification.AcActivities[0].object) {
      object = notification.AcActivities[0].object;
    }
    if (notification.type === "notification.post.new") {
      return ideaName + this.t("post.new");
    } else if (notification.type === "notification.post.endorsement") {
      if (
        notification.AcActivities[0].type === "activity.post.endorsement.new"
      ) {
        return ideaName + this.t("endorsedYourPost");
      } else {
        return ideaName + this.t("opposedYourPost");
      }
    } else if (notification.type === "notification.point.new") {
      if (notification.AcActivities[0].Point!.value > 0) {
        return ideaName + this.t("point.forAdded");
      } else {
        return ideaName + this.t("point.againstAdded");
      }
    } else if (notification.type === "notification.point.quality") {
      if (notification.AcActivities[0].type === "activity.point.helpful.new") {
        return ideaName + this.t("upVotedPoint");
      } else {
        return ideaName + this.t("downVotedPoint");
      }
    } else if (
      notification.type == "notification.generalUserNotification" &&
      object
    ) {
      return this.t(object.type) + " " + object.name;
    } else {
      return "";
    }
  }

  _displayToast(notifications: Array<AcNotificationData>) {
    const notMyNotifications = notifications.filter((notification) => {
      const activityUser = notification.AcActivities[0].User;
      return (
        window.appUser.user &&
        activityUser &&
        window.appUser.user.id != activityUser.id &&
        notification.type !== "notification.generalUserNotification"
      );
    });

    if (notMyNotifications && notMyNotifications.length > 0) {
      const activityUser = notMyNotifications[0].AcActivities[0].User;
      window.appDialogs.getDialogAsync(
        "notificationToast",
        (dialog: AcNotificationToast) => {
          dialog.openDialog(
            activityUser,
            this._getNotificationText(notMyNotifications[0]) || "",
            notMyNotifications[0].type ===
              "notification.generalUserNotification"
          );
        }
      );
    }
  }

  _finalizeAfterResponse(notifications: Array<AcNotificationData>) {
    if (notifications.length > 0) {
      if (
        !this.latestProcessedNotificationAt ||
        this.latestProcessedNotificationAt < notifications[0].updated_at
      ) {
        this.latestProcessedNotificationAt = notifications[0].updated_at;
      }
      this.moreToLoad = true;
    }

    setTimeout(() => {
      //TODO: See if needed
      if (this.$$("#list")) {
        //this.$$("#list").fire('iron-resize');
      }
    }, 100);
  }

  async _loadMoreData() {
    this._clearScrollThreshold();
    if (this.oldestProcessedNotificationAt && !this.loadingMoreData) {
      this.loadingMoreData = true;
      try {
        const notificationsResponse = await this._getNotifications({
          oldestProcessedNotificationAt: this.oldestProcessedNotificationAt,
        });
        if (notificationsResponse.notifications.length === 0) {
          this.moreToLoad = false;
        }
        this._processNotifications(notificationsResponse);
      } finally {
        this.loadingMoreData = false;
      }
    }
  }

  async loadNewData() {
    if (this.latestProcessedNotificationAt) {
      this._loadNewNotificationsResponse(
        await this._getNotifications({
          latestProcessedNotificationAt: this.latestProcessedNotificationAt,
        })
      );
    } else if (!this.latestProcessedNotificationAt) {
      this._loadNewNotificationsResponse(await this._getNotifications());
    }
  }
}
