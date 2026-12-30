import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { YpMediaHelpers } from "../common/YpMediaHelpers.js";

import { CollectionTabTypes, YpCollection } from "./yp-collection.js";
import { YpCollectionItemsList } from "./yp-collection-items-list.js";
import { type PropertyValues, TemplateResult, html, nothing, LitElement, css } from "lit";
import { customElement, property, state } from "lit/decorators.js";

import "@material/web/tabs/tabs.js";
import "@material/web/tabs/secondary-tab.js";
import "@material/web/fab/fab.js";

import "./yp-group-header.js";
import "../ac-activities/ac-activities.js";

import "../yp-post/yp-posts-list.js";
import "../yp-post/yp-post-card-add.js";
import "../yp-category/yp-category-list-view.js";
import { YpPostsList } from "../yp-post/yp-posts-list.js";
import type { YpPostMap } from "../yp-post/yp-post-map.js";
import { MdTabs } from "@material/web/tabs/tabs.js";
import { keyed } from "lit/directives/keyed.js";

import { YpSnackbar } from "../yp-app/yp-snackbar.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import { YpGroupType } from "./ypGroupType.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";
import "./yp-xls-download.js";

// TODO: Remove
interface AcActivity extends LitElement {
  scrollToItem(item: YpDatabaseItem): () => void;
  loadNewData(): () => void;
}

export const GroupTabTypes: Record<string, number> = {
  Open: 0,
  InProgress: 1,
  Successful: 2,
  Failed: 3,
  Newsfeed: 4,
  Map: 5,
};

@customElement("yp-group")
export class YpGroup extends YpCollection {
  private static readonly postStatusFilters = [
    "open",
    "in_progress",
    "successful",
    "failed",
  ];

  @property({ type: Object })
  override collection: YpGroupData | undefined;

  @property({ type: String })
  searchingFor: string | undefined;

  @property({ type: Boolean })
  hasNonOpenPosts = false;

  @property({ type: Boolean })
  disableNewPosts = false;

  @property({ type: Boolean })
  minimizeWorkflow = false;

  @property({ type: Number })
  selectedGroupTab = GroupTabTypes.Open;

  configCheckTimer: ReturnType<typeof setTimeout> | undefined;

  @state()
  newGroupRefresh = false;

  @state()
  isImportingCode = false;

  @state()
  tabCounters: Record<string, number> = {};

  tabCountersLoadId = 0;
  tabCountersLoadingForGroupId: number | undefined;
  hasAutoSelectedDefaultPostStatusTab = false;
  userSelectedPostStatusTab = false;
  configCheckTTL = 45000;
  @state() private compactIdeas = false;

  private get useCompactIdeas() {
    return this.compactIdeas && !this.wide && !this.noHeader && !this.hideBigHeaders &&
      !(this.collection?.configuration as YpGroupConfiguration | undefined)?.hideStatsAndMembership;
  }

  private toggleCompactIdeas() {
    this.compactIdeas = !this.compactIdeas;
    try {
      localStorage.setItem("yp-compact-ideas", String(this.compactIdeas));
    } catch {
      // The layout can still be changed while storage is unavailable.
    }
  }

  private _configCheckGeneration = 0;
  private _syncingGroupTabSelection = false;

  constructor() {
    super("group", "post", "lightbulb_outline", "post.create");
  }

  override async themeApplied() {
    super.themeApplied();
    this.setStaticThemeFromConfig();
    this.requestUpdate();
  }

  override connectedCallback() {
    super.connectedCallback();
    try {
      this.compactIdeas = localStorage.getItem("yp-compact-ideas") === "true";
    } catch {
      // Retain the in-memory choice.
    }
    this.addListener("yp-post-count", this._updateTabPostCount);
    this.addListener(
      "yp-refresh-activities-scroll-threshold",
      this._clearScrollThreshold
    );
    this._startConfigCheckTimer();
  }

  override disconnectedCallback() {
    this._cancelConfigCheckTimer();
    super.disconnectedCallback();
    this.removeListener("yp-post-count", this._updateTabPostCount);
    this.removeListener(
      "yp-refresh-activities-scroll-threshold",
      this._clearScrollThreshold
    );
  }

  _cancelConfigCheckTimer() {
    this._configCheckGeneration += 1;
    if (this.configCheckTimer) {
      clearTimeout(this.configCheckTimer);
      this.configCheckTimer = undefined;
    }
  }

  _startConfigCheckTimer() {
    this._cancelConfigCheckTimer();
    if (this.collection && this._isCurrentCollection(this.collection.id)) {
      this.configCheckTimer = setTimeout(
        this._getGroupConfig.bind(this),
        this.configCheckTTL
      );
    }
  }

  async _getGroupConfig() {
    const collection = this.collection;
    const generation = this._configCheckGeneration;
    if (collection && this._isCurrentCollection(collection.id)) {
      const groupConfiguration = (await window.serverApi.getGroupConfiguration(
        collection.id
      )) as YpGroupConfiguration;
      if (generation !== this._configCheckGeneration ||
        this.collection !== collection || !this._isCurrentCollection(collection.id)) {
        return;
      }
      if (groupConfiguration) {
        if (
          this._doesGroupRequireRefresh(
            (this.collection as YpGroupData).configuration,
            groupConfiguration
          )
        ) {
          window.appDialogs.getDialogAsync(
            "masterToast",
            (toast: YpSnackbar) => {
              toast.textContent = this.t("groupConfigurationHasBeenUpdated");
              toast.timeoutMs = 7500;
            }
          );
          this._refreshAjax();
        }
        this._startConfigCheckTimer();
      } else {
        this._cancelConfigCheckTimer();
      }
    } else {
      this._cancelConfigCheckTimer();
    }
  }

  _doesGroupRequireRefresh(
    groupConfigA: YpGroupConfiguration,
    groupConfigB: YpGroupConfiguration
  ) {
    if (groupConfigA && groupConfigB) {
      if (
        groupConfigA.canVote !== groupConfigB.canVote ||
        groupConfigA.canAddNewPosts !== groupConfigB.canAddNewPosts ||
        groupConfigA.disableDebate !== groupConfigB.disableDebate ||
        groupConfigA.hideNewPost !== groupConfigB.hideNewPost
      ) {
        return true;
      } else {
        return false;
      }
    } else {
      return false;
    }
  }

  _updateTabPostCount(event: CustomEvent) {
    const tabCounterInfo = event.detail;
    if (tabCounterInfo.count !== undefined && tabCounterInfo.count !== null) {
      this.tabCounters = {
        ...this.tabCounters,
        [tabCounterInfo.type]: tabCounterInfo.count,
      };
    }

    this._setupOpenTab();

    setTimeout(() => {
      this.requestUpdate();
    });
  }

  _setupOpenTab() {
    if (this.hasNonOpenPosts) {
      if (
        this.collection!.configuration &&
        (this.collection!.configuration as YpGroupConfiguration)
          .makeMapViewDefault
      ) {
        console.log("Not opening tabs with ideas in map mode");
      } else {
        if (
          !this.hasAutoSelectedDefaultPostStatusTab &&
          !this.userSelectedPostStatusTab &&
          this._hasLoadedAllTabPostCounts()
        ) {
          this.hasAutoSelectedDefaultPostStatusTab = true;
          if (this.selectedGroupTab === GroupTabTypes.Open) {
            if (this.tabCounters["open"] && this.tabCounters["open"] > 0) {
              this.selectedGroupTab = GroupTabTypes.Open;
            } else if (
              this.tabCounters["in_progress"] &&
              this.tabCounters["in_progress"] > 0
            ) {
              this._selectTabFromCounts(GroupTabTypes.InProgress);
            } else if (
              this.tabCounters["successful"] &&
              this.tabCounters["successful"] > 0
            ) {
              this._selectTabFromCounts(GroupTabTypes.Successful);
            } else if (
              this.tabCounters["failed"] &&
              this.tabCounters["failed"] > 0
            ) {
              this._selectTabFromCounts(GroupTabTypes.Failed);
            }
          }
        }
      }
    }
  }

  _selectTabFromCounts(tabIndex: number) {
    if (this.selectedGroupTab === tabIndex) return;

    this.selectedGroupTab = tabIndex;
    this.requestUpdate();
  }

  _hasLoadedAllTabPostCounts() {
    return YpGroup.postStatusFilters.every(
      type => this.tabCounters[type] !== undefined
    );
  }

  async _loadTabPostCounts() {
    if (
      !this.collection ||
      !this._isCurrentCollection(this.collection.id) ||
      !this.hasNonOpenPosts ||
      this._hasLoadedAllTabPostCounts() ||
      this.tabCountersLoadingForGroupId === this.collection.id
    ) {
      return;
    }

    const groupId = this.collection.id;
    const loadId = ++this.tabCountersLoadId;
    this.tabCountersLoadingForGroupId = groupId;

    try {
      const counts = await Promise.all(
        YpGroup.postStatusFilters.map(async statusFilter => {
          const countInfo = (await window.serverApi.getCategoriesCount(
            groupId,
            statusFilter
          )) as YpCategoriesCountInfo | void;

          return [statusFilter, countInfo?.allPostCount || 0] as const;
        })
      );

      if (
        !this.collection ||
        !this._isCurrentCollection(groupId) ||
        this.collection.id !== groupId ||
        this.tabCountersLoadId !== loadId
      ) {
        return;
      }

      this.tabCounters = {
        ...this.tabCounters,
        ...Object.fromEntries(counts),
      };

      this._setupOpenTab();
      this.requestUpdate();
    } catch (error) {
      console.error("Error loading group tab counts", error);
    } finally {
      if (this.tabCountersLoadingForGroupId === groupId && this.tabCountersLoadId === loadId) {
        this.tabCountersLoadingForGroupId = undefined;
      }
    }
  }

  tabLabelWithCount(type: string): string {
    const labelTranslation = this.t("posts." + type);
    if (type === "inProgress") type = "in_progress";

    if (this.tabCounters[type] && this.tabCounters[type] > 0) {
      return `${labelTranslation} (${this.tabCounters[type]})`;
    } else {
      return labelTranslation;
    }
  }

  getCurrentTabElement(): HTMLElement | undefined {
    let element: HTMLElement | undefined | null;

    switch (this.selectedGroupTab) {
      case GroupTabTypes.Open:
        element = this.$$("#openPostList");
        break;
      case GroupTabTypes.InProgress:
        element = this.$$("#in_progressPostList");
        break;
      case GroupTabTypes.Successful:
        element = this.$$("#successfulPostList");
        break;
      case GroupTabTypes.Failed:
        element = this.$$("#failedPostList");
        break;
      case GroupTabTypes.Newsfeed:
        element = this.$$("#newsfeed");
        break;
      case GroupTabTypes.Map:
        element = this.$$("#postMap");
        break;
    }

    if (element === null) element = undefined;

    return element;
  }

  override async getCollection() {
    if (!this.isConnected || !this.collectionId) return;
    const bypassCache = this._collectionAccessChanged;
    const request = this._beginCollectionRequest();
    this._cancelConfigCheckTimer();
    window.appGlobals.retryMethodAfter401Login = this._boundGetCollection;
    this.hasNonOpenPosts = false;
    this.tabCounters = {};
    this.tabCountersLoadId += 1;
    this.tabCountersLoadingForGroupId = undefined;
    this.hasAutoSelectedDefaultPostStatusTab = false;
    this.userSelectedPostStatusTab = this._hasExplicitTabRoute;

    try {
      const cachedGroup = bypassCache ? undefined : window.appGlobals.cache.groupItemsCache[request.id];
      if (!cachedGroup) {
        this.collection = undefined;
        this.collectionItems = undefined;
      }
      const groupResults = cachedGroup ? undefined :
        (await window.serverApi.getCollection(request.type, request.id)) as
          YpGroupResults | undefined;
      if (!this._isCurrentCollectionRequest(request)) return;
      const group = cachedGroup ?? groupResults?.group;
      if (!group) return;
      if (!group.configuration) group.configuration = {} as YpGroupConfiguration;

      let folderItems: YpGroupData[] | undefined;
      if (group.is_group_folder) {
        const groupFolder = (await window.serverApi.getGroupFolder(request.id)) as YpGroupResults;
        if (!this._isCurrentCollectionRequest(request)) return;
        folderItems = groupFolder.group.Groups;
      }
      this._collectionAccessChanged = false;
      this.collection = group;
      if (groupResults) this.hasNonOpenPosts = groupResults.hasNonOpenPosts;
      if (group.is_group_folder) {
        group.configuration.groupType = YpGroupType.Folder;
        this.collectionItemType = "group";
        this.collectionItems = folderItems;
      }
      this.refresh();
      if (!cachedGroup) this._loadTabPostCounts();
      if (this._isCurrentCollectionRequest(request) && group.Community?.Domain) {
        window.appGlobals.setCurrentDomain(group.Community.Domain);
      }
    } finally {
      if (this._isCurrentCollectionRequest(request) &&
        window.appGlobals.retryMethodAfter401Login === this._boundGetCollection) {
        window.appGlobals.retryMethodAfter401Login = undefined;
      }
      this._finishCollectionRequest(request);
    }
  }

  private get _showNonOpenStatusTabs() {
    // Keep a requested status available even when its post list is empty or
    // a reload temporarily resets hasNonOpenPosts.
    return this.hasNonOpenPosts || [
      GroupTabTypes.InProgress, GroupTabTypes.Successful, GroupTabTypes.Failed,
    ].includes(this.selectedGroupTab);
  }

  _selectGroupTab(event: CustomEvent) {
    if (this._syncingGroupTabSelection) return;
    const activeTabIndex = (event.currentTarget as MdTabs).activeTabIndex;
    // Resolve the index against the current layout before changing selection:
    // leaving an empty status also removes the status tabs on the next render.
    const selectedTab = !this._showNonOpenStatusTabs && activeTabIndex > 0
      ? activeTabIndex + 3 : activeTabIndex;
    this.userSelectedPostStatusTab = true;
    this.selectedGroupTab = selectedTab;
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed);
    // Leaving the inline editor keeps this group mounted. Consume its deferred
    // refresh before rendering the list so the first page only loads once.
    if (changed.has("subRoute") && window.appGlobals.groupNeedsRefresh &&
        this.hasActivePostEditor && !this.isNewPost && this.collection &&
        this._isCurrentCollection(this.collection.id)) {
      window.appGlobals.groupNeedsRefresh = false;
      void this.getCollection();
    }
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);
    void this._syncGroupTabSelection();
  }

  private async _syncGroupTabSelection() {
    const tabs = this.$$("#groupTabs") as MdTabs | null;
    if (!tabs) return;
    await tabs.updateComplete;
    if (!this.isConnected || this.isUpdatePending || tabs !== this.$$("#groupTabs")) return;

    // Material applies activeTabIndex immediately. Setting it in the template
    // would use the old children before Lit inserts/removes the status tabs.
    const activeTabIndex = !this._showNonOpenStatusTabs &&
      this.selectedGroupTab >= GroupTabTypes.Newsfeed
      ? this.selectedGroupTab - 3 : this.selectedGroupTab;
    if (tabs.activeTabIndex === activeTabIndex) return;
    this._syncingGroupTabSelection = true;
    try {
      tabs.activeTabIndex = activeTabIndex;
    } finally {
      this._syncingGroupTabSelection = false;
    }
  }

  _openHelpPageIfNeededOnce() {
    if (
      this.collection &&
      !sessionStorage.getItem("yp-welcome-for-group-" + this.collection.id)
    ) {
      setTimeout(() => {
        if (
          this.collection &&
          this.collection.configuration &&
          this.collection.configuration.welcomePageId
        ) {
          this.fire("yp-open-page", {
            pageId: this.collection.configuration.welcomePageId,
          });
          sessionStorage.setItem(
            "yp-welcome-for-group-" + this.collection.id,
            "true"
          );
        }
      }, 1200);
    }
  }

  //TODO: Check this and rename
  _refreshAjax() {
    setTimeout(() => {
      this.getCollection();
      const newsfeed = this.$$("#newsfeed") as AcActivity;
      if (newsfeed) {
        newsfeed.loadNewData();
      }

      //TODO: Get this working
      const postsMap = this.$$("#postMap") as YpPostMap;
      if (postsMap) {
        postsMap.requestUpdate();
      }
    }, 100);
  }

  async _newPost() {
    window.appGlobals.activity("open", "newPost");
    if (!(await window.appUser.ensureLoginChecked())) {
      window.appUser.loginForNewPost(
        this.collectionId!,
        this.collection?.configuration as YpGroupConfiguration
      );
    } else {
      YpNavHelpers.redirectTo("/group/" + this.collectionId + "/new_post");
    }
  }

  _clearScrollThreshold() {
    (
      this.$$("#scrollTheshold") as IronScrollThresholdInterface
    ).clearTriggers();
  }

  private get _hasExplicitTabRoute() {
    return ["open", "inProgress", "in_progress", "successfull", "successful",
      "failed", "news", "map"].includes(this.subRoute?.split("/")[2] ?? "");
  }

  override _setSelectedTabFromRoute(routeTabName: string): void {
    let tabNumber;

    switch (routeTabName) {
      case "open":
        tabNumber = GroupTabTypes.Open;
        break;
      case "inProgress":
      case "in_progress":
        tabNumber = GroupTabTypes.InProgress;
        break;
      case "successfull":
      case "successful":
        tabNumber = GroupTabTypes.Successful;
        break;
      case "failed":
        tabNumber = GroupTabTypes.Failed;
        break;
      case "news":
        tabNumber = GroupTabTypes.Newsfeed;
        break;
      case "map":
        tabNumber = GroupTabTypes.Map;
        break;
      default:
        tabNumber = this.collection?.id === this.collectionId &&
          this.collection?.configuration?.makeMapViewDefault
          ? GroupTabTypes.Map : GroupTabTypes.Open;
        break;
    }

    if (tabNumber !== undefined) {
      this.userSelectedPostStatusTab = this._hasExplicitTabRoute;
      this.selectedGroupTab = tabNumber;
      window.appGlobals.activity(
        "open",
        this.collectionType + "_tab_" + routeTabName
      );
    }
  }

  get _isCurrentPostsTab(): boolean {
    return (
      this.selectedGroupTab == GroupTabTypes.Open ||
      this.selectedGroupTab == GroupTabTypes.InProgress ||
      this.selectedGroupTab == GroupTabTypes.Successful ||
      this.selectedGroupTab == GroupTabTypes.Failed
    );
  }

  _loadMoreData() {
    if (this._isCurrentPostsTab) {
      const tab = this.getCurrentTabElement() as YpPostsList;
      if (tab) {
        tab._loadMoreData();
      } else {
        console.error("Cant find tab to load data on" + this.selectedGroupTab);
      }
    } else {
      console.error("Trying to load more data on non posts tab");
    }
  }

  goToPostOrNewsItem() {
    if (this._isCurrentPostsTab) {
      //TODO: See what if this is needed
    } else if (
      this.selectedGroupTab === GroupTabTypes.Newsfeed &&
      window.appGlobals.cache.cachedActivityItem !== undefined
    ) {
      const list = this.$$("#newsfeed") as IronListInterface;
      if (list) {
        list.scrollToItem(window.appGlobals.cache.cachedActivityItem);
        window.appGlobals.cache.cachedActivityItem = undefined;
      } else {
        console.warn("No group activities for scroll to item");
      }
    }
  }

  //TODO: Implment this if needed
  /*
  _retryGoToPostIdTab: function (tabId) {
        this.async(function () {
          var tab = this.$$("#"+tabId);
          if (tab && window.appGlobals.cachedPostItem!==null) {
            tab.scrollToPost(window.appGlobals.cachedPostItem);
            window.appGlobals.cachedPostItem = null;
          } else {
            console.warn("Cant find tab or scroll post "+tabId+ " not retrying for item "+window.appGlobals.cachedPostItem);
          }
        }, 100);
      },

      _selectedTabChanged: function (tabName) {
        if (tabName=='config') {
          this.async(function () {
          });
          var configRoute = this.listRoute.path;
          var groupId = this.idRoute.path.split("/")[1];
          var configOverride= configRoute.substring(1, configRoute.length);
          if (groupId && configOverride && configOverride!="")
            window.appGlobals.setupGroupConfigOverride(groupId, configOverride);
          this.set('selectedTab', 'open');
        } else {
          if (this.group) {
            //TODO (for new version): Change the URL to match the tab without reloading everything
            //this.redirectTo("/group/" + this.group.id + '/' + tabName);
          }

          if (tabName == "map") {
            this.set('mapActive', true);
          } else {
            this.set('mapActive', false);
          }

          if (tabName && window.appGlobals) {
            window.appGlobals.activity('open', 'group_tab_' + tabName,'',
              { id: this.groupId });
          }

          this.async(function () {
            var news = this.$$("#groupActivities");
            if (news) {
              news.fireResize();
            }
          }, 300);
        }
        this._clearScrollThreshold();
      },
*/

  //TODO: Make sure to capture the caching from this
  /* _groupIdChanged: function (groupId, oldGroupId) {
        this._cancelConfigCheckTimer();
        if (groupId && groupId!=this.lastValidGroupId) {
          this.newGroupRefresh = true;
          this.set('lastValidGroupId', groupId);
          this.set('group', null);
          this.$.groupCard.resetGroup();
          this.$.tabCountOpen.innerHTML = "";
          if (this.hasNonOpenPosts) {
            this.$$("#tabCountInProgress").innerHTML = "";
            this.$$("#tabCountSuccessful").innerHTML = "";
            this.$$("#tabCountFailed").innerHTML = "";
          }
          this.set('hasNonOpenPosts', false);
          this.set('tabCounters', {});
          var groupIdInt = parseInt(groupId);

          if (!this.selectedTab ||
             (oldGroupId &&
              this.selectedTab==='map' &&
              !this.group.configuration.makeMapViewDefault
             )) {
            this.set('selectedTab', 'open');
            this._setupOpenTab();
          }

          if (window.appGlobals.groupItemsCache && window.appGlobals.groupItemsCache[groupIdInt]) {
            this._groupResponse(null, { response: {
                group: window.appGlobals.groupItemsCache[groupIdInt],
                checkServerForNonOpenPosts: true
              }});
            window.appGlobals.groupItemsCache[groupIdInt] = null;
            console.info("Using cache for group id "+groupId);
            this.refresh();
          } else {
            this._getGroup();
          }
        }
      },*/

  override setupTheme() {
    const group = this.collection as YpGroupData;

    try {
      if (group.configuration && group.configuration.theme) {
        if (group.configuration.inheritThemeFromCommunity && group.Community) {
          window.appGlobals.theme.setTheme(
            undefined,
            group.Community.configuration
          );
        } else {
          window.appGlobals.theme.setTheme(undefined, group.configuration);
        }
      } else if (
        group.configuration &&
        group.configuration.themeOverrideColorPrimary
      ) {
        window.appGlobals.theme.setTheme(undefined, group.configuration);
      } else if (group.Community && group.Community.configuration.theme) {
        window.appGlobals.theme.setTheme(
          undefined,
          group.Community.configuration
        );
      } else if (group.theme_id) {
        window.appGlobals.theme.setTheme(group.theme_id, group.configuration);
      } else if (
        group.Community &&
        group.Community.configuration.themeOverrideColorPrimary
      ) {
        window.appGlobals.theme.setTheme(
          group.Community.theme_id,
          group.Community.configuration
        );
      } else if (
        group.Community &&
        group.Community.Domain &&
        group.Community.Domain.configuration.theme
      ) {
        window.appGlobals.theme.setTheme(group.Community.Domain.theme_id);
      } else {
        window.appGlobals.theme.setTheme(1);
      }
    } catch (error) {
      console.error("Error setting group theme", error);
    }
  }

  setupThemeOld() {
    const group = this.collection as YpGroupData;
    if (
      group.configuration &&
      (group.configuration.theme != null ||
        group.configuration.themeOverrideColorPrimary != null)
    ) {
      window.appGlobals.theme.setTheme(undefined, group.configuration);
    } else if (
      group.Community &&
      (group.Community.configuration.theme != null ||
        (group.Community.configuration &&
          group.Community.configuration.themeOverrideColorPrimary))
    ) {
      window.appGlobals.theme.setTheme(
        group.Community.theme_id,
        group.Community.configuration
      );
    } else if (
      group.Community &&
      group.Community.Domain &&
      group.Community.Domain.configuration.theme != null
    ) {
      window.appGlobals.theme.setTheme(group.Community.Domain.theme_id);
    } else {
      window.appGlobals.theme.setTheme(1);
    }
  }

  override async refresh(fromMainApp = false) {
    super.refresh();
    const group = this.collection as YpGroupData;

    if (group) {
      this._openHelpPageIfNeededOnce();
      group.configuration = window.appGlobals.overrideGroupConfigIfNeeded(
        group.id,
        group.configuration
      );

      this.disableNewPosts = !YpAccessHelpers.groupAcceptsPosts(group.configuration);

      setTimeout(async () => {
        if (this.collection !== group || !this._isCurrentCollection(group.id)) return;
        const checkResults = (await window.serverApi.getHasNonOpenPosts(
          group.id
        )) as YpGetNonOpenPostsResponse | void;

        if (checkResults && this.collection === group && this._isCurrentCollection(group.id)) {
          this.hasNonOpenPosts = checkResults.hasNonOpenPosts;
          if (this.hasNonOpenPosts) {
            this._loadTabPostCounts();
          }
        }
      });

      window.appGlobals.analytics.setCommunityAnalyticsTracker(
        group.Community?.google_analytics_code
      );

      if (group.Community?.configuration) {
        window.appGlobals.analytics.setCommunityPixelTracker(
          group.Community.configuration.facebookPixelId
        );
      }

      this.setupTheme();

      if (group.configuration.locationHidden) {
        if (group.configuration.locationHidden == true) {
          this.locationHidden = true;
        } else {
          this.locationHidden = false;
        }
      } else {
        this.locationHidden = false;
      }

      if (
        group.configuration.useCommunityTopBanner &&
        group.Community &&
        group.Community.CommunityHeaderImages &&
        group.Community.CommunityHeaderImages.length > 0
      ) {
        this.headerImageUrl = YpMediaHelpers.getImageFormatUrl(
          group.Community.CommunityHeaderImages,
          0
        );
      } else if (
        group.GroupHeaderImages &&
        group.GroupHeaderImages.length > 0
      ) {
        this.headerImageUrl = YpMediaHelpers.getImageFormatUrl(
          group.GroupHeaderImages as Array<YpImageData>,
          0
        );
      }

      let backPath;
      let headerTitle;

      const isAdmin = YpAccessHelpers.checkGroupAccess(
        this.collection as YpGroupData
      );

      if (group.configuration.customBackURL) {
        backPath = group.configuration.customBackURL;
        headerTitle = group.configuration.customBackName;
      } else if (
        group.Community &&
        group.Community.configuration &&
        group.Community.configuration.redirectToGroupId &&
        !isAdmin
      ) {
        backPath = "/domain/" + group.Community!.Domain!.id;
        headerTitle = group.Community!.Domain!.name;
      } else {
        backPath = "/community/" + group.community_id;
        headerTitle = group.Community!.name;
      }

      this.fire("yp-change-header", {
        headerTitle: headerTitle,
        headerDescription: group.Community?.description,
        headerIcon: "social:group",
        documentTitle: group.name,
        enableSearch: true,
        disableCollectionUpLink:
          group.configuration &&
          group.configuration.disableCollectionUpLink === true,
        hideHelpIcon: group.configuration.hideHelpIcon ? true : null,
        useInfoIconInsteadOfHelpIcon:
          group.configuration.useInfoIconInsteadOfHelpIcon ? true : null,
        useHardBack: this._useHardBack(group.configuration),
        backPath: backPath,
      });

      window.appGlobals.setAnonymousGroupStatus(group);
      window.appGlobals.setRegistrationQuestionGroup(group);

      if (
        group.configuration &&
        group.configuration.disableFacebookLoginForGroup === true
      ) {
        window.appGlobals.disableFacebookLoginForGroup = true;
      } else {
        window.appGlobals.disableFacebookLoginForGroup = false;
      }

      if (group.configuration && group.configuration.externalGoalTriggerUrl) {
        window.appGlobals.externalGoalTriggerGroupId = group.id;
      } else {
        window.appGlobals.externalGoalTriggerGroupId = undefined;
      }

      if (
        group.Community &&
        group.Community.configuration &&
        group.Community.configuration.signupTermsPageId &&
        group.Community.configuration.signupTermsPageId != -1
      ) {
        window.appGlobals.signupTermsPageId =
          group.Community.configuration.signupTermsPageId;
      } else {
        window.appGlobals.signupTermsPageId = undefined;
      }

      this._setupGroupSaml(group);

      window.appGlobals.currentGroup = group;

      if (
        (group.configuration &&
          group.configuration.forceSecureSamlLogin &&
          !YpAccessHelpers.checkGroupAccess(group)) ||
        (group.Community &&
          group.Community.configuration &&
          group.Community.configuration.forceSecureSamlLogin &&
          !YpAccessHelpers.checkCommunityAccess(group.Community))
      ) {
        window.appGlobals.currentForceSaml = true;
      } else {
        window.appGlobals.currentForceSaml = false;
      }

      if (group.configuration && group.configuration.makeMapViewDefault &&
        !this.userSelectedPostStatusTab) {
        this.selectedGroupTab = GroupTabTypes.Map;
      }

      if (
        group.Community &&
        group.Community.configuration &&
        group.Community.configuration.highlightedLanguages
      ) {
        window.appGlobals.setHighlightedLanguages(
          group.Community!.configuration.highlightedLanguages
        );
      } else {
        window.appGlobals.setHighlightedLanguages(undefined);
      }

      if (this.hasNonOpenPosts && this.tabCounters) {
        this._setupOpenTab();
      }

      if (group.configuration && group.configuration.maxNumberOfGroupVotes) {
        window.appUser.calculateVotesLeftForGroup(group);
      }

      if (
        group &&
        group.configuration &&
        group.configuration.isDataVisualizationGroup &&
        group.configuration.dataForVisualizationJson
      ) {
        window.appDialogs.loadDataViz();
      }
    }

    if (
      this.hasNonOpenPosts &&
      this.tabCounters &&
      (this.newGroupRefresh || fromMainApp === true)
    ) {
      this._setupOpenTab();
    }

    this.newGroupRefresh = false;

    window.appGlobals.postLoadGroupProcessing(group);

    this._startConfigCheckTimer();

    //TODO: Get this working, when you go back and fourth between survey group you get the wrong one until reload
    /*if (fromMainApp &&
      (this.collection as YpGroupData).configuration.groupType == 1
    ) {
      await this.updateComplete;
      const survey = this.$$("#aoiSurvey") as AoiSurvey;
      await survey.getEarl();
      this.requestUpdate();
    }*/
    this.requestUpdate();
  }

  _setupGroupSaml(group: YpGroupData) {
    if (
      group.Community &&
      group.Community.configuration &&
      group.Community.configuration.customSamlDeniedMessage
    ) {
      window.appGlobals.currentSamlDeniedMessage =
        group.Community.configuration.customSamlDeniedMessage;
    } else {
      window.appGlobals.currentSamlDeniedMessage = undefined;
    }

    if (
      group.Community &&
      group.Community.configuration &&
      group.Community.configuration.customSamlLoginMessage
    ) {
      window.appGlobals.currentSamlLoginMessage =
        group.Community.configuration.customSamlLoginMessage;
    } else {
      window.appGlobals.currentSamlLoginMessage = undefined;
    }
  }

  scrollToCollectionItemSubClass() {
    if (
      this.collection &&
      window.appGlobals.cache.backToCommunityGroupItems &&
      window.appGlobals.cache.backToCommunityGroupItems[this.collection.id]
    ) {
      (this.$$("#collectionItems") as YpCollectionItemsList).scrollToItem(
        window.appGlobals.cache.backToCommunityGroupItems[this.collection.id]
      );
      window.appGlobals.cache.backToCommunityGroupItems[this.collection.id] =
        undefined;
    }
  }

  //TODO: Fix moving on to the next group with focus if 0 ideas in Open
  override renderTabs() {
    if (this.collection && !this.tabsHidden && !this.hideBigHeaders) {
      return html`
        <div class="tabRow">
          <md-tabs
            id="groupTabs"
            ?labels-only=${this.largeFont || (this.tabLabelWithCount("open").length +
              this.t("post.tabs.news").length + this.t("post.tabs.location").length > 24)}
            @change="${this._selectGroupTab}"
          >
            <md-secondary-tab ?has-static-theme="${this.hasStaticTheme}"
              >${this.tabLabelWithCount("open")}<md-icon slot="icon"
                >lightbulb_outline</md-icon
              ></md-secondary-tab
            >
            ${this._showNonOpenStatusTabs
              ? html`
                  <md-secondary-tab ?has-static-theme="${this.hasStaticTheme}"
                    >${this.tabLabelWithCount("inProgress")}<md-icon slot="icon"
                      >lightbulb_outline</md-icon
                    ></md-secondary-tab
                  >
                  <md-secondary-tab ?has-static-theme="${this.hasStaticTheme}"
                    >${this.tabLabelWithCount("successful")}<md-icon slot="icon"
                      >lightbulb_outline</md-icon
                    ></md-secondary-tab
                  >
                  <md-secondary-tab ?has-static-theme="${this.hasStaticTheme}"
                    >${this.tabLabelWithCount("failed")}<md-icon slot="icon"
                      >lightbulb_outline</md-icon
                    >
                  </md-secondary-tab>
                `
              : nothing}
            ${this.renderNewsAndMapTabs()}
          </md-tabs>
        </div>
      `;
    } else {
      return nothing;
    }
  }

  renderXlsDownload() {
    return html`<yp-xls-download
      .collectionId="${this.collectionId as number}"
      .collectionType="${this.collectionType}"
    ></yp-xls-download>`;
  }

  renderPostList(statusFilter: string): TemplateResult {
    if (!this.collection) return html``;

    const group = this.collection as YpGroupData;
    const config = group.configuration as YpGroupConfiguration;
    const hasCategories = group.Categories && group.Categories.length > 0;
    const subRouteSegments = this.subRoute?.split("/").filter(Boolean) || [];
    const showCategoryPortal =
      !!config.categoryListView &&
      hasCategories &&
      !subRouteSegments.includes("posts") &&
      !subRouteSegments.includes("search");

    return html`
      ${this.hideBigHeaders
        ? html`
            <div class="smallHeader">
              ${this.collection.name}
              <span class="smallHeaderCounter"
                >${this.tabCounters && this.tabCounters["open"] != undefined
                  ? `(${this.tabCounters["open"]})`
                  : ""}</span
              >
            </div>
          `
        : nothing}
      <div
        class="xlsDownloadContainer"
        ?hidden="${!YpAccessHelpers.checkGroupAccess(
          this.collection as YpGroupData
        ) || !window.location.href.includes("agentBundle")}"
      >
        ${this.renderXlsDownload()}
      </div>
      <div class="layout vertical center-center">
        ${showCategoryPortal
          ? html`
              <yp-category-list-view
                id="${statusFilter}CategoryList"
                role="main"
                aria-label="${this.t("posts.posts")}"
                .statusFilter="${statusFilter}"
                .group="${this.collection as YpGroupData}"
                .hideFilterAndSearch=${!!group.configuration.hidePostFilterAndSearch}
              ></yp-category-list-view>
            `
          : html`
              <yp-posts-list
                class=${this.useCompactIdeas ? "compact" : ""}
                id="${statusFilter}PostList"
                role="main"
                ?hideCategories=${!!this.hideBigHeaders}
                aria-label="${this.t("posts.posts")}"
                .selectedGroupTab="${this.selectedGroupTab}"
                .listRoute="${this.subRoute}"
                .statusFilter="${statusFilter}"
                .searchingFor="${this.searchingFor}"
                ?grid="${this.collection?.configuration?.itemViewMode ===
                "grid"}"
                .group="${this.collection as YpGroupData}"
              ></yp-posts-list>
            `}
      </div>
    `;
  }

  renderCurrentGroupTabPage(): TemplateResult | undefined {
    let page: TemplateResult | undefined;

    switch (this.selectedGroupTab) {
      case GroupTabTypes.Open:
        page = this.renderPostList("open");
        break;
      case GroupTabTypes.InProgress:
        page = this.renderPostList("in_progress");
        break;
      case GroupTabTypes.Successful:
        page = this.renderPostList("successful");
        break;
      case GroupTabTypes.Failed:
        page = this.renderPostList("failed");
        break;
      case GroupTabTypes.Newsfeed:
        page = html` <ac-activities
          id="newsfeed"
          .selectedGroupTab="${this.selectedGroupTab}"
          .collectionType="${this.collectionType}"
          .collectionId=${this.collection!.id}
        ></ac-activities>`;
        break;
      case GroupTabTypes.Map:
        page = this.views.render("yp-post-map", () => import("../yp-post/yp-post-map.js"), html`<yp-post-map
          id="postMap"
          .collectionType="${this.collectionType}"
          .collectionId="${this.collectionId!}"
        ></yp-post-map>`);
        break;
    }

    return page;
  }

  renderAllOurIdeas() {
    if (!this.collection) return html``;
    return html`
      <aoi-survey
        id="aoiSurvey"
        .collectionId=${this.collection.id}
        .collection=${this.collection}
      ></aoi-survey>
    `;
  }

  renderStaticHtml() {
    return html`
      <div class="layout vertical">
        ${unsafeHTML(
          (this.collection as YpGroupData).configuration.staticHtml?.content
        )}
        <div
          class="layout vertical center-center"
          ?hidden="${!YpAccessHelpers.checkGroupAccess(
            this.collection as YpGroupData
          )}"
        >
          <md-icon-button
            id="menuButton"
            @click="${this._openAdmin}"
            title="${this.t("group.edit")}"
            aria-label="${this.t("group.edit")}"
            ><md-icon>settings</md-icon>
          </md-icon-button>
        </div>
        <ac-activities
          id="newsfeed"
          .label="${this.t("addComment")}"
          .notLoggedInLabel="${this.t("loginToAddComment")}"
          .addLabel="${this.t("addComment")}"
          .selectedGroupTab="${this.selectedGroupTab}"
          .collectionType="${this.collectionType}"
          .collectionId=${this.collection!.id}
        ></ac-activities>
      </div>
    `;
  }

  private renderCreateAction() {
    if (this.hideBigHeaders || (this.collection?.configuration as YpGroupConfiguration)?.hideNewPost) return nothing;
    return html`<yp-post-card-add
      slot="create"
      class="createFab"
      .group=${this.collection}
      .disableNewPosts=${this.disableNewPosts}
      @new-post=${this._newPost}
    ></yp-post-card-add>`;
  }

  override renderHeader(includeCreate = false) {
    return this.collection && !this.noHeader && !this.hideBigHeaders
      ? html`
          <div class="layout vertical center-center header">
            <yp-group-header
              .compact=${this.useCompactIdeas}
              @yp-toggle-compact-ideas=${this.toggleCompactIdeas}
              .collection="${this.collection}"
              .collectionType="${this.collectionType}"
              aria-label="${this.collectionType}"
              role="banner"
            >${includeCreate ? this.renderCreateAction() : nothing}</yp-group-header>
          </div>
        `
      : nothing;
  }

  get cleanedGroupType() {
    let groupType = 0;
    if ((this.collection as YpGroupData).configuration.groupType) {
      // If groupType is string, convert it to number
      //TODO: convert it to number when storing but keep this for backwards compatibility
      if (
        typeof (this.collection as YpGroupData).configuration.groupType ===
        "string"
      ) {
        groupType = parseInt(
          (this.collection as YpGroupData).configuration
            .groupType as unknown as string
        );
      } else {
        groupType = (this.collection as YpGroupData).configuration
          .groupType as unknown as number;
      }
    }

    return groupType;
  }

  static override get styles() {
    return [
      super.styles,
      css`
        yp-post-card-add.createFab {
          width: auto;
          max-width: 100%;
          margin: 0;
        }

        .tabRow {
          min-width: 0;
          max-width: 100%;
        }

        #groupTabs { width: 100%; }

        @media (max-width: 960px) {
          .tabRow { width: 100%; }
          #groupTabs md-secondary-tab {
            flex: 1 0 auto;
            box-sizing: border-box;
            width: auto;
            padding-inline: clamp(8px, 3vw, 16px);
          }
        }

        @media (max-width: 480px) {
          #groupTabs[labels-only] md-icon { display: none; }
        }

        @media (max-width: 360px) {
          #groupTabs md-secondary-tab { padding-inline: 8px; }
        }
        .mainContent { margin-inline: var(--yp-page-inset, 1rem); }
        .xlsDownloadContainer {
          padding-left: 32px;
          padding-top: 8px;
        }

        yp-posts-list {
          width: 100%;
          min-width: 0;
        }

        .smallHeaderFixedTop {
          position: absolute;
          top: 0;
          z-index: 0;
          left: 0;
          right: 0;
          height: 96px;
          min-height: 96px;
        }

        .smallHeader {
          margin-left: 60px;
          font-size: 36px;
          font-weight: 700;
          margin-top: 96px;
          font-family: var(--md-ref-typeface-brand);
        }

        .smallHeaderCounter {
          font-size: 30px;
          font-weight: 700;
          font-family: var(--md-ref-typeface-brand);
          padding-left: 16px;
          padding-bottom: 2px;
        }

        @media (max-width: 960px) {
          .mainContent { margin-inline: 0; }
        }
      `,
    ];
  }

  renderAgentsOps() {
    return html`<ps-operations-manager
      class="agentManager"
      .minimizeWorkflow="${this.minimizeWorkflow}"
      .groupId="${this.collection!.id}"
      .group="${this.collection as YpGroupData}"
    ></ps-operations-manager>`;
  }

  renderGroupFolder() {
    if (this.collectionItems) {
      return html`<div class="currentPage layout vertical center-center">
        <div class="topContainer">
          <yp-collection-items-list
            id="collectionItems"
            .collectionItems="${this.collectionItems}"
            .collection="${this.collection}"
            .collectionType="${this.collectionType}"
            .collectionItemType=${this.collectionItemType ?? "group"}
            .collectionId="${this.collectionId!}"
            ?grid="${this.collection?.configuration?.itemViewMode === "grid"}"
            ?useEvenOddItemLayout="${this.useEvenOddItemLayout}"
          ></yp-collection-items-list>
        </div>
      </div> `;
    } else {
      return html`<md-linear-progress aria-label=${this.t("Loading")} indeterminate></md-linear-progress>`;
    }
  }

  get isNewPost() {
    if (this.collection) {
      if (
    //    YpAccessHelpers.checkGroupAccess(this.collection as YpGroupData) &&
        !this.disableNewPosts
      ) {
        return (
          this.subRoute?.endsWith("/new_post") ||
          this.subRoute?.endsWith("/new_post/")
        );
      } else {
        return false;
      }
    } else {
      return false;
    }
  }

  override render() {
    if (!this.collection || !this.collection.configuration) {
      return html`<md-linear-progress aria-label=${this.t("Loading")} indeterminate></md-linear-progress>`;
    }

    if (this.isNewPost) {
      return this.views.render("yp-post-edit", () => import("../yp-post/yp-post-edit.js"), html`
        <yp-post-edit
          disableDialog
          new
          .group="${this.collection as YpGroupData}"
        ></yp-post-edit>
      `);
    }

    switch (this.cleanedGroupType) {
      case YpGroupType.IdeaGenerationAndDebate:
        return this.renderYpGroup();

      case YpGroupType.Folder:
        return this.renderGroupFolder();

      case YpGroupType.AllOurIdeas:
        return this.views.render(
          "aoi-survey", () => import("../allOurIdeas/aoi-survey.js"), this.renderAllOurIdeas()
        );

      case YpGroupType.StaticHtml:
        return this.renderStaticHtml();

      case YpGroupType.PsAgentWorkflow:
        return this.views.render(
          "ps-operations-manager", () => import("../policySynth/ps-operations-manager.js"), this.renderAgentsOps()
        );

      case YpGroupType.LiveWorkflow:
        return this.views.render(
          "yp-live-workflow",
          () => import("../live-workflows/yp-live-workflow.js"),
          html`<yp-live-workflow .groupId=${this.collection.id}></yp-live-workflow>`
        );

      default:
        return html``;
    }
  }

  get hideBigHeaders() {
    return window.appGlobals.originalQueryParameters.forAgentBundle;
  }

  renderYpGroup() {
    return html`
      <div class="layout vertical center-center">
        <div class="layout vertical topContainer">
          ${this.noHeader ? this.renderCreateAction() : this.renderHeader(true)}
          <div class="layout horizontal mainContent wrap">
            ${this.renderTabs()}
            <div class="flex"></div>
          </div>
        </div>
      </div>
      <div class="currentPage layout vertical center-center">
        <div class="topContainer">
          ${keyed(this.selectedGroupTab, this.renderCurrentGroupTabPage())}
        </div>
      </div>
    `;
  }
}
