import { html, css, nothing } from "lit";
import { property, customElement, state } from "lit/decorators.js";

import "@material/web/button/outlined-button.js";
import "../yp-point/yp-point-news-story-edit.js";

import "./ac-activity.js";
import "./ac-activity-recommended-posts.js";

import { virtualList } from "../common/virtualizer.js";
import "@material/web/button/filled-button.js";

import { YpBaseElementWithLogin } from "../common/yp-base-element-with-login.js";
import { LitVirtualizer } from "@lit-labs/virtualizer";
import { flow } from "@lit-labs/virtualizer/layouts/flow.js";
import { ShadowStyles } from "../common/ShadowStyles.js";
import { YpConfirmationDialog } from "../yp-dialog-container/yp-confirmation-dialog.js";

// activitiesPage returns the newest 20 rows and a cursor even for a short page.
const activityPageSize = 20;

@customElement("ac-activities")
export class AcActivities extends YpBaseElementWithLogin {
  @property({ type: Boolean })
  disableNewPosts = false;

  @property({ type: Boolean })
  noRecommendedPosts = true;

  @property({ type: Boolean })
  gotInitialData = false;

  @property({ type: Array })
  activities: Array<AcActivityData> | undefined;

  @property({ type: Number })
  domainId: number | undefined;

  @property({ type: String })
  label: string | undefined;

  @property({ type: String })
  addLabel: string | undefined;

  @property({ type: String })
  notLoggedInLabel: string | undefined;

  @property({ type: Number })
  collectionId!: number;

  @property({ type: String })
  collectionType!: string;

  @property({ type: Number })
  communityId: number | undefined;

  @property({ type: Number })
  groupId: number | undefined;

  @property({ type: Number })
  postId: number | undefined;

  @property({ type: Number })
  postGroupId: number | undefined;

  @property({ type: Number })
  userId: number | undefined;

  @property({ type: String })
  mode: "activities" | "news_feeds" = "activities";

  @property({ type: String })
  url: string | undefined;

  @property({ type: String })
  latestProcessedActivityAt: string | undefined;

  @property({ type: String })
  oldestProcessedActivityAt: string | undefined;

  @property({ type: Number })
  activityIdToDelete: number | undefined;

  @property({ type: Array })
  recommendedPosts: Array<YpPostData> | undefined;

  @state() closeNewsfeedSubmissions = false;

  _moreToLoad = false;
  private feedGeneration = 0;
  private fillOnConnect = false;
  private latestRequest = 0;
  private readonly feedLayout = flow();
  @state() private loadFailed?: "older" | "newer";

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);

    if (changedProperties.has("domainId")) {
      this._domainIdChanged();
    }

    if (changedProperties.has("communityId")) {
      this._communityIdChanged();
    }

    if (changedProperties.has("groupId")) {
      this._groupIdChanged();
    }

    if (changedProperties.has("postId")) {
      this._postIdChanged();
    }

    if (changedProperties.has("userId")) {
      this._userIdChanged();
    }
  }

  static override get styles() {
    return [
      super.styles,
      ShadowStyles,
      css`
        :host {
          height: 100%;
        }

        lit-virtualizer {
          height: 100vh;
          width: 100vw;
        }

        .addNewsBox {
          background-color: var(--md-sys-primary-container);
          color: var(--md-sys-on-primary-container);
          width: 550px;
          height: 100%;
          padding-left: 16px;
          padding-right: 16px;
          margin-top: 32px;
          margin-left: 16px;
          margin-right: 16px;
        }

        @media (max-width: 600px) {
          .addNewsBox {
            width: 100%;
            height: 100%;
            margin-bottom: 8px;
            margin-top: 8px;
            margin-left: 0;
            margin-right: 0;
          }
        }

        @media (max-width: 340px) {
          .addNewsBox {
            width: 100%;
            height: 100%;
            margin-bottom: 8px;
            margin-top: 8px;
            margin-left: 0;
            margin-right: 0;
          }
        }

        .activityContainer {
          width: 550px;
          margin: 0;
          padding: 0;
          margin-bottom: 16px;
          margin-top: 16px;
          background-color: var(--md-sys-color-surface-container-low);
        }

        @media (max-width: 600px) {
          .activityContainer {
            width: 100%;
          }
        }

        .recommendedPosts[not-active] {
          display: none;
        }

        .recommendedPosts[small] {
          display: none;
        }

        .mainActivityContent {
          height: 100% !important;
        }

        .headerUserImage {
          padding-top: 16px;
        }

        h1 {
          font-size: 24px;
        }

        md-outlined-button {
        }

        md-icon {
        }

        .createdAt {
          margin-top: 16px;
          font-size: 14px;
        }

        yp-ajax {
        }

        .deleteIcon {
          position: absolute;
          right: 0px;
          bottom: 8px;
        }

        .withCursor {
          cursor: pointer;
        }

        @media (max-width: 960px) {
          .recommendedPosts {
            display: none !important;
          }
        }

        .topLevelActivitiesContainer[wide] {
        }

        [hidden] {
          display: none !important;
        }

        .spinnerContainer {
          margin-top: 32px;
        }

        .topSpinnerContainer {
          margin-top: 16px;
        }

        .notLoggedInButton {
          margin-top: 8px;
          width: 250px;
          margin-bottom: 8px;
          text-align: center;
        }

        .topLevelActivitiesContainer[rtl] {
          direction: rtl;
        }
      `,
    ];
  }

  renderItem(activity: AcActivityData, index: number) {
    return html`
      <div class="layout vertical center-center" style="width: 100%;">
        <ac-activity
          .hasLoggedInUser="${this.isLoggedIn}"
          class="activityContainer"
          .activity="${activity}"
          .postId="${this.postId}"
          .groupId="${this.groupId}"
          .communityId="${this.communityId}"
          .domainId="${this.domainId}"
        ></ac-activity>
      </div>
    `;
  }

  override render() {
    return html`
      <div
        class="layout horizontal topLevelActivitiesContainer center-center"
        ?wide=${this.wide}
        ?rtl="${this.rtl}"
      >
        <div class="layout vertical  center-center">
          ${this.loggedInUser
            ? html`
                <div
                  .loggedInUser="${this.isLoggedIn}"
                  ?hidden="${this.closeNewsfeedSubmissions || !this.activities}"
                  class="addNewsBox"
                >
                  <yp-point-news-story-edit
                    .label="${this.label}"
                    .notLoggedInLabel="${this.notLoggedInLabel}"
                    .addLabel="${this.addLabel}"
                    .domainId="${this.domainId}"
                    .communityId="${this.communityId}"
                    .groupId="${this.groupId}"
                    .postGroupId="${this.postGroupId}"
                    .postId="${this.postId}"
                    @refresh="${this.loadNewData}"
                  >
                  </yp-point-news-story-edit>
                </div>
              `
            : html`
                <div
                  class="layout horizontal center-center"
                  style="width: 100%;"
                >
                  <md-filled-button
                    class="layout horizontal notLoggedInButton"
                    @click="${this._openLogin}"
                  >
                    ${this.t("loginToShareALink")}</md-filled-button
                  >
                </div>
              `}
          ${this.activities
            ? html`
                <lit-virtualizer
                  id="list"
                  ${virtualList(this.activities, this.renderItem.bind(this))}
                  .layout=${this.feedLayout}
                  @rangeChanged=${this.scrollEvent}
                ></lit-virtualizer>
              `
            : nothing}
          ${this.loadFailed ? html`<div role="alert">
            ${this.t("loadActivitiesFailed")}
            <md-outlined-button @click=${this.retryLoad}>${this.t("retryAction")}</md-outlined-button>
          </div>` : nothing}
        </div>

        <div
          class="layout vertical self-start recommendedPosts"
          ?notActive="${this.noRecommendedPosts}"
          ?small=${!this.wide}
          ?hidden="${!this.recommendedPosts}"
        >
          <ac-activity-recommended-posts
            id="recommendedPosts"
            .recommendedPosts="${this.recommendedPosts}"
            class="layout vertical"
          ></ac-activity-recommended-posts>
        </div>
      </div>
    `;
  }

  scrollEvent(event: { last: number }) {
    //TODO: Check this logic

    if (
      this.activities &&
      this._moreToLoad &&
      event.last != -1 &&
      event.last < this.activities.length &&
      event.last + 5 >= this.activities.length
    ) {
      void this._loadMoreData();
    }
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addListener("yp-point-deleted", this._pointDeleted);
    this.addListener(
      "yp-refresh-activities-scroll-threshold",
      this._clearScrollThreshold
    );

    this.addListener("yp-delete-activity", this._deleteActivity);

    switch (this.collectionType) {
      case "domain":
        this.domainId = this.collectionId;
        break;
      case "community":
        this.communityId = this.collectionId;
        break;
      case "group":
        this.groupId = this.collectionId;
        break;
      case "post":
        this.postId = this.collectionId;
        break;
      case "user":
        this.userId = this.collectionId;
        break;
    }
    if (this.fillOnConnect) {
      this.fillOnConnect = false;
      const generation = this.feedGeneration;
      void this.updateComplete.then(() => {
        if (generation === this.feedGeneration) void this._loadMoreData();
      });
    }
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeListener("yp-point-deleted", this._pointDeleted);
    this.removeListener(
      "yp-refresh-activities-scroll-threshold",
      this._clearScrollThreshold
    );

    this.removeListener("yp-delete-activity", this._deleteActivity);
  }

  _openLogin() {
    this.fire("yp-open-login");
  }

  _pointDeleted(event: CustomEvent) {
    if (this.activities) {
      for (let i = 0; i < this.activities.length; i++) {
        if (this.activities[i].Point) {
          if (this.activities[i].Point!.id == event.detail.pointId) {
            this._removeActivityId(this.activities[i].id);
          }
        }
      }
    }
  }

  get wideListOffset() {
    if (this.groupId) {
      return "800";
    } else {
      return "415";
    }
  }

  get ironListResizeScrollThreshold() {
    if (this.wide) {
      return 800;
    } else {
      return 300;
    }
  }

  //TODO: Look into if this is needed
  get ironListPaddingTop() {
    let offset = (this.$$("#list") as HTMLElement | null)?.offsetTop ?? 0;
    offset -= 75;

    if (!this.isLoggedIn && !this.groupId) offset -= 75;

    if (offset > 0) {
      console.info("News scroll offset: " + offset);
      return offset;
    } else {
      if (this.groupId) {
        if (this.wide) {
          offset = this.isLoggedIn ? 700 : 580;
        } else {
          offset = this.isLoggedIn ? 950 : 690;
        }
      } else {
        if (this.wide) {
          offset = this.isLoggedIn ? 600 : 400;
        } else {
          offset = this.isLoggedIn ? 700 : 610;
        }
      }
      console.info("News (manual) scroll offset: " + offset);
      return offset;
    }
  }

  _removeActivityId(activityId: number) {
    this.activities = this.activities?.filter(item => item.id !== activityId);
  }

  _deleteActivity(event: CustomEvent) {
    this.activityIdToDelete = event.detail.id;
    window.appDialogs.getDialogAsync(
      "confirmationDialog",
      (dialog: YpConfirmationDialog) => {
        dialog.open(
          this.t("activity.confirmDelete"),
          this._reallyDelete.bind(this)
        );
      }
    );
  }

  async _reallyDelete() {
    let type, collectionId;
    if (this.domainId) {
      type = "domains";
      collectionId = this.domainId;
    } else if (this.communityId) {
      type = "communities";
      collectionId = this.communityId;
    } else if (this.groupId) {
      type = "groups";
      collectionId = this.groupId;
    } else if (this.postId) {
      type = "posts";
      collectionId = this.postId;
    } else if (this.userId) {
      type = "users";
      collectionId = this.postId;
    }

    const activityId = this.activityIdToDelete;
    if (type && collectionId && activityId) {
      const generation = this.feedGeneration;
      const result = await window.serverApi.deleteActivity(type, collectionId, activityId)
        .catch(() => null);
      if (generation !== this.feedGeneration) return;
      if (!result || result.error || result.isError || result.activityId !== activityId) {
        this.reportWriteFailure();
        return;
      }
      this._removeActivityId(activityId);
      if (this.activityIdToDelete === activityId) this.activityIdToDelete = undefined;
    } else {
      console.error("No activity found to delete");
    }
  }

  _generateRequest(typeId: number, typeName: string) {
    if (!typeId) return;
    this.feedGeneration++;
    this.latestProcessedActivityAt = undefined;
    this.oldestProcessedActivityAt = undefined;
    this.gotInitialData = false;
    this.noRecommendedPosts = true;
    this._moreToLoad = true;
    this.loadFailed = undefined;
    this.mode = "activities";
    this.url = "/api/" + this.mode + "/" + typeName + "/" + typeId;
    void this._loadMoreData();
    if (typeName !== "posts") void this._getRecommendations(typeName, typeId);
  }

  async _loadMoreData() {
    if (!this.url || !this._moreToLoad) return;
    if (!this.isConnected) {
      // A short page may need more items. Wait for the cached feed to reopen.
      this.fillOnConnect = true;
      return;
    }
    this._moreToLoad = false;
    await this.fetchActivities(false);
  }

  async loadNewData() {
    if (this.url) await this.fetchActivities(true);
  }

  private async fetchActivities(newData: boolean) {
    const generation = this.feedGeneration;
    const previous = newData ? this.latestProcessedActivityAt : this.oldestProcessedActivityAt;
    const query = newData ? "afterDate" : "beforeDate";
    const base = this.url!;
    let url = previous ? `${base}?${query}=${encodeURIComponent(previous)}` : base;
    const request = newData ? ++this.latestRequest : undefined;
    // A cached page still owns this cursor and its retry state while detached.
    const isCurrent = () => generation === this.feedGeneration &&
      (!newData || request === this.latestRequest);
    try {
      // Keep the refresh separate from ordinary scroll pagination. Once a
      // beforeDate is supplied the API no longer filters by afterDate.
      const additions: AcActivityData[] = [];
      let before: string | undefined;
      while (true) {
        const page = await window.serverApi.getAcActivities(url) as AcActivitiesResponse | null;
        if (!isCurrent()) return;
        if (!Array.isArray(page?.activities)) throw new Error("Missing activities");
        if (!newData || !previous) {
          // A previously empty feed needs a historical cursor for its first page.
          this._processResponse(page, newData && !!this.activities?.length);
          break;
        }
        const newer = page.activities.filter(activity => activity.created_at > previous);
        additions.push(...newer);
        if (newer.length < activityPageSize) {
          // Advance the boundary only after the whole gap is loaded. On
          // failure a retry can still start at the original afterDate.
          this._processResponse({ ...page, activities: additions }, true);
          break;
        }
        const cursor = page.oldestProcessedActivityAt;
        if (!cursor || cursor <= previous || (before && cursor >= before)) {
          throw new Error("Activity refresh cursor did not advance");
        }
        before = cursor;
        url = `${base}?beforeDate=${encodeURIComponent(cursor)}`;
      }
      if (this.loadFailed === (newData ? "newer" : "older")) this.loadFailed = undefined;
    } catch {
      if (isCurrent()) this.loadFailed = newData ? "newer" : "older";
    }
  }

  private retryLoad() {
    const newer = this.loadFailed === "newer";
    this.loadFailed = undefined;
    if (newer) return this.loadNewData();
    this._moreToLoad = true;
    return this._loadMoreData();
  }

  _domainIdChanged() {
    if (this.domainId) {
      this.activities = undefined;
      this.recommendedPosts = undefined;
      this._generateRequest(this.domainId, "domains");
    }
  }

  _communityIdChanged() {
    if (this.communityId) {
      this.activities = undefined;
      this.recommendedPosts = undefined;
      this._generateRequest(this.communityId, "communities");
    }
  }

  _groupIdChanged() {
    if (this.groupId) {
      this.activities = undefined;
      this.recommendedPosts = undefined;
      this._generateRequest(this.groupId, "groups");
    }
  }

  _postIdChanged() {
    if (this.postId) {
      this.activities = undefined;
      this.recommendedPosts = undefined;
      this._generateRequest(this.postId, "posts");
    }
  }

  _userIdChanged() {
    if (this.userId) {
      this.activities = undefined;
      this.recommendedPosts = undefined;
      this._generateRequest(this.userId, "users");
    }
  }

  _clearScrollThreshold() {
    //TODO: Do we need this?
    //this.$$("#scrollTheshold").clearTriggers();
  }

  async _getRecommendations(typeName: string, typeId: number) {
    let allowRecommendations = true;
    if (this.activities && this.activities.length > 0) {
      if (
        this.activities[0].Group &&
        this.activities[0].Group.configuration &&
        this.activities[0].Group.configuration.hideRecommendationOnNewsFeed
      ) {
        allowRecommendations = false;
      }
      if (
        this.activities[0].Community &&
        this.activities[0].Community.configuration &&
        this.activities[0].Community.configuration.hideRecommendationOnNewsFeed
      ) {
        allowRecommendations = false;
      }
    }
    if (allowRecommendations) {
      const generation = this.feedGeneration;
      const results = await window.serverApi.getRecommendations(typeName, typeId);
      if (generation !== this.feedGeneration) return;
      this.recommendedPosts = Array.isArray(results) ? results : [];
      this.noRecommendedPosts = !this.recommendedPosts?.length;
    } else {
      this.noRecommendedPosts = true;
    }
  }

  _processResponse(activitiesResponse: AcActivitiesResponse, newData = false) {
    const existing = this.activities ?? [];
    const ids = new Set(existing.map(item => item.id));
    const activities = activitiesResponse.activities.filter(item => {
      if (item.id == null) return true;
      if (ids.has(item.id)) return false;
      ids.add(item.id);
      return true;
    });
    for (const activity of activities) {
      const revisions = activity.Point?.PointRevisions;
      const revision = revisions?.[revisions.length - 1];
      if (activity.Point && revision) activity.Point.latestContent = revision.content;
      if (!this.latestProcessedActivityAt || this.latestProcessedActivityAt < activity.created_at) {
        this.latestProcessedActivityAt = activity.created_at;
      }
    }
    this.gotInitialData = true;
    this.activities = newData ? [...activities, ...existing] : [...existing, ...activities];
    const first = this.activities[0];
    this.closeNewsfeedSubmissions = !!(first?.Group?.configuration?.closeNewsfeedSubmissions ||
      first?.Community?.configuration?.closeNewsfeedSubmissions);
    if (!newData) {
      const cursor = activitiesResponse.oldestProcessedActivityAt;
      // A page without a new cursor must not trigger the same request again.
      this._moreToLoad = !!cursor && cursor !== this.oldestProcessedActivityAt && activities.length > 0;
      if (cursor) this.oldestProcessedActivityAt = cursor;
      if (this._moreToLoad && (this.activities.length < 15 ||
          (activities.length < 3 && this.activities.length < 100))) {
        void this._loadMoreData();
      }
    }
    if (this.isConnected) this.fireGlobal("yp-refresh-activities-scroll-threshold", {});
  }

  scrollToItem(item: AcActivityData) {
    console.log("Activity scrolling to item");
    if (item && this.activities) {
      for (let i = 0; i < this.activities.length; i++) {
        if (this.activities[i] == item) {
          (this.$$("#list") as LitVirtualizer).scrollToIndex(i);
          break;
        }
      }
    }
    //      this.fireGlobal('yp-refresh-activities-scroll-threshold');
    //TODO: Get workgin
    //(this.$$('#activitiesList') as LitVirtualizer).scrollToItem(item);
  }

  fireResize() {
    console.log("fireResize");
    //TODO: Is this needed
    //this.$$("#activitiesList").fire('iron-resize');
  }
}
