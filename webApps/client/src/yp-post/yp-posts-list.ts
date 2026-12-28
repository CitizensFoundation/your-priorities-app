import { html, css } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element.js";
import { isPostsPage, mergePosts, postsPageUrl } from "./post-list-request.js";
import type { YpCurrentPostListRequest } from "../yp-app/YpCache.js";
import "@material/web/button/text-button.js";
import { virtualList } from "../common/virtualizer.js";
import "./yp-post-card.js";
import type { LitVirtualizer } from "@lit-labs/virtualizer";
import { flow } from "@lit-labs/virtualizer/layouts/flow.js";
import { grid } from "@lit-labs/virtualizer/layouts/grid.js";

import "@material/web/iconbutton/icon-button.js";
import "@material/web/textfield/outlined-text-field.js";

import "./yp-posts-filter.js";
import "./yp-post-list-item.js";
import "./yp-post-list-gallery-item.js";

import { ShadowStyles } from "../common/ShadowStyles.js";
import { YpPostCard } from "./yp-post-card.js";
import { YpPostsFilter } from "./yp-posts-filter.js";
import { nothing, TemplateResult } from "lit";
import { ifDefined } from "lit/directives/if-defined.js";
import { TextField } from "@material/web/textfield/internal/text-field.js";

@customElement("yp-posts-list")
export class YpPostsList extends YpBaseElement {
  @property({ type: String })
  searchingFor: string | undefined;

  @property({ type: String })
  subTitle: string | undefined;

  @property({ type: String })
  filter = "newest";

  @property({ type: String })
  statusFilter = "open";

  @property({ type: Boolean })
  hideCategories = false;

  @property({ type: Array })
  posts: Array<YpPostData> | undefined;

  //TODO: Check if we still want to use this like that
  @property({ type: Number })
  userId: number | undefined;

  @property({ type: Object })
  group!: YpGroupData;

  @property({ type: Number })
  categoryId: number | undefined;

  @property({ type: Number })
  postsCount: number | undefined;

  @property({ type: String })
  selectedCategoryName: string | undefined;

  @property({ type: Number })
  selectedGroupTab: number | undefined;

  @property({ type: Boolean })
  noPosts = false;

  @state() private searchDraft = "";
  @state() private loading = false;
  @state() private loadFailed = false;
  private request?: AbortController;
  private activeQuery?: string;
  private readonly postRefreshes = new Map<number, symbol>();
  private readonly listLayout = flow();
  private readonly gridLayout = grid({
    itemSize: { width: "420px", height: "442px" },
    gap: "64px 32px",
    justify: "center",
    padding: "0",
  });
  private readonly renderItem = (post: YpPostData, index: number) => this.renderPostItem(post, index);
  private readonly postKey = (post: YpPostData) => post.id;
  private nextOffset = 0;

  @property({ type: Boolean, reflect: true })
  grid = false;

  @state() randomSeed: number | undefined;

  @state() moreToLoad = false;

  moreFromScrollTriggerActive = false;

  private readonly _boundScrollToPostForGroupId = (event: CustomEvent) =>
    this.scrollToPostForGroupId(event);

  // For YpIronListHelper

  static override get styles() {
    return [super.styles, css`
      :host, .topMost { display: block; min-width: 0; width: 100%; }
      .resultsStatus {
        padding: 0.75rem var(--yp-page-inset, 1rem);
        text-align: center;
        color: var(--md-sys-color-on-surface-variant);
      }
      .more { align-self: center; }
      .searchContainer {
        display: flex;
        flex-wrap: wrap;
        align-items: start;
        gap: var(--yp-control-gap, 0.75rem);
        box-sizing: border-box;
        padding: 1.25rem var(--yp-page-inset, 1rem) 0.25rem;
        width: 100%;
      }
      :host(.compact) { --yp-idea-bottom-space: 0.75rem; }
      :host(.compact) .searchContainer { padding-block: 0.75rem 0; }
      :host(.compact) lit-virtualizer { margin-block-start: 0.875rem; }
      :host(.compact) yp-post-list-item:not([is-last-item]) { margin-block-end: 0.875rem; }
      .searchBoxContainer, yp-posts-filter, #searchInput {
        box-sizing: border-box;
        min-width: 0;
        margin: 0;
      }
      #searchInput {
        width: 100%;
        scroll-margin-block-start: calc(var(--top-app-bar-height, 60px) + 0.5rem);
      }
      .searchBoxContainer { flex: 1.5 1 18rem; }
      yp-posts-filter { flex: 1 1 13rem; }
      .searchContainer[has-categories] yp-posts-filter { flex-basis: 28rem; }
      lit-virtualizer {
        min-width: 0;
        width: 100%;
        margin-block-start: 1.25rem;
      }
      yp-post-card { height: 435px; width: 416px; }
      yp-post-list-item {
        width: 100%;
        max-width: 100%;
        box-sizing: border-box;
        margin-block: 0 1.375rem;
      }
      yp-post-list-item[is-last-item] { margin-block-end: 5rem; }
      @media (max-width: 960px) {
        .searchBoxContainer { flex: 1.5 1 11rem; }
        yp-posts-filter { flex: 1 1 8.5rem; }
        .searchContainer[stacked] .searchBoxContainer { flex-basis: 100%; }
        .searchContainer[has-categories] yp-posts-filter { flex-basis: 19rem; }
      }
    `];
  }

  _searchKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      this._search();
    } else if (event.key === "Escape") {
      this._clearSearch();
    }
  }

  override render() {
    if (!this.group) return nothing;
    return html`
      <div class="layout vertical topMost">
        <div
          class="searchContainer"
          ?has-categories=${!!this.group.Categories?.length}
          ?stacked=${this.largeFont || this.t("searchFor").length > 12 ||
            this.t("sortIdeas").length > 12 || this.t("post." + this.filter).length > 10}
          ?hidden="${this.group.configuration.hidePostFilterAndSearch}"
        >
          <div class="layout horizontal center-center searchBoxContainer">
            <md-outlined-text-field
              id="searchInput"
              hasTrailingIcon
              @keydown="${this._searchKey}"
              .label="${this.t("searchFor")}"
              .value="${this.searchDraft}"
              @input=${(event: Event) => this.searchDraft = (event.target as TextField).value}
              inputmode="search"
              enterkeyhint="search"
              class="searchBox"
            >
              ${this.searchingFor && this.searchDraft.trim() === this.searchingFor
                ? html`
                    <md-icon-button
                      slot="trailing-icon"
                      aria-label="${this.t("clearSearchInput")}"
                      @click="${this._clearSearch}"
                      class="clear-search-trigger"
                      ><md-icon>clear</md-icon></md-icon-button
                    >
                  `
                : html`
                    <md-icon-button
                      slot="trailing-icon"
                      aria-label="${this.t("startSearch")}"
                      @click="${this._search}"
                      ><md-icon>search</md-icon></md-icon-button
                    >
                  `}
            </md-outlined-text-field>
          </div>
          <yp-posts-filter
            ?hidden="${this.hideCategories || !!this.searchingFor}"
            @click="${this._tapOnFilter}"
            .subTitle="${this.subTitle ? this.subTitle : ""}"
            class="filter"
            id="postsFilter"
            .tabName="${this.statusFilter}"
            @refresh-group="${this.refreshGroupFromFilter}"
            @yp-search-changed=${(event: CustomEvent<string>) => this.searchingFor = event.detail || undefined}
            .group="${this.group}"
            .filter="${this.filter}"
            .statusFilter="${this.statusFilter}"
            .searchingFor="${this.searchingFor}"
            .categoryId="${this.categoryId}"
            .postsCount="${this.postsCount}"
          >
          </yp-posts-filter>
        </div>
        <div role="status" class="resultsStatus"
          ?hidden=${this.loadFailed || (!this.noPosts && !this.searchingFor && (!this.loading || !!this.posts?.length))}>
          ${this.loading && !this.posts?.length ? this.t("loadingIdeas")
            : this.noPosts && !this.loadFailed
              ? this.searchingFor || this.categoryId ? this.t("noMatchingIdeas")
                : !this.group.configuration.allPostsBlockedByDefault ? this.t("noIdeasHere") : nothing
              : this.searchingFor && this.postsCount !== undefined
                ? html`${this.t("matchingIdeas")} · ${this.postsCount}` : nothing}
        </div>
        <div class="layout horizontal center-center" aria-busy=${this.loading}>
          ${this.posts?.length
            ? html`
                <lit-virtualizer
                  id="list"
                  ${virtualList(this.posts, this.renderItem, this.postKey)}
                  .layout=${this.effectiveGrid ? this.gridLayout : this.listLayout}
                  @rangeChanged=${this.scrollEvent}
                ></lit-virtualizer>
              `
            : nothing}
        </div>
        ${this.loadFailed
          ? html`<div class="resultsStatus" role="alert">
              ${this.t("loadIdeasFailed")}
              <md-text-button @click=${this.retryPage}>${this.t("retryAction")}</md-text-button>
            </div>`
          : this.moreToLoad && !this.loading
            ? html`<md-text-button class="more" @click=${this._loadMoreData}>
                ${this.t("moreIdeas")}
              </md-text-button>` : nothing}
      </div>
    `;
  }

  renderPostItem(post: YpPostData, index?: number | undefined): TemplateResult {
    if (this.effectiveGrid) {
      return html`
        <yp-post-card
          aria-label="${post.name}"
          role="article"
          @click=${this._selectedItemChanged}
          id="postCard${post.id}"
          class="card"
          .post="${post}"
        >
        </yp-post-card>
      `;
    }
    return this.galleryListFormat
      ? html`
          <yp-post-list-gallery-item
            aria-label="${post.name}"
            ?is-last-item="${this._isLastItem(index!)}"
            role="article"
            @click=${this._selectedItemChanged}
            id="postCard${post.id}"
            class="card"
            .post="${post}"
          >
          </yp-post-list-gallery-item>
        `
      : html`
          <yp-post-list-item
            aria-label="${post.name}"
            ?is-last-item="${this._isLastItem(index!)}"
            role="article"
            @click=${this._selectedItemChanged}
            id="postCard${post.id}"
            .post="${post}"
          >
          </yp-post-list-item>
        `;
  }

  get effectiveGrid() {
    return this.grid && this.wide && !this.galleryListFormat;
  }

  get desktopListFormat() {
    return this.wide && this.group != undefined && this.posts != undefined;
  }

  get galleryListFormat() {
    return (
      this.group &&
      this.group.configuration &&
      this.group.configuration.galleryMode === true
    );
  }

  get wideNotListFormat() {
    return (
      this.wide &&
      !this.desktopListFormat &&
      this.group != undefined &&
      this.posts != undefined
    );
  }

  _isLastItem(index: number) {
    return this.posts && index >= this.posts.length - 1;
  }

  _categoryChanged(event: CustomEvent) {
    if (event.detail) {
      this.categoryId = event.detail;
    } else {
      this.categoryId = undefined;
    }
  }

  _filterChanged(event: CustomEvent) {
    this.filter = event.detail;
  }

  _clearSearch() {
    this.searchDraft = "";
    this.searchingFor = undefined;
    this.$$("#searchInput")?.focus();
  }

  scrollEvent(event: { last: number }) {
    //TODO: Check this logic
    if (
      this.posts &&
      this.moreToLoad && !this.loading && !this.loadFailed &&
      !this.moreFromScrollTriggerActive &&
      event.last != -1 &&
      event.last < this.posts.length &&
      event.last + 5 >= this.posts.length
    ) {
      this.moreFromScrollTriggerActive = true;
      this._loadMoreData();
    }
  }

  scrollToPostForGroupId(event: CustomEvent) {
    const groupId = event.detail.groupId;
    const postId = event.detail.postId;
    if (groupId && postId && this.group && this.group.id === groupId) {
      const posts = window.appGlobals.cache.currentPostListForGroup[groupId];
      if (posts) {
        for (let i = 0; i < posts.length; i++) {
          if (posts[i].id == postId) {
            const list = this.$$("#list") as LitVirtualizer | null;
            list?.scrollToIndex(i, "center");

            const totalPostsCount =
              window.appGlobals.cache.getPostCountsForGroup(groupId);
            const hasLoadedAllKnownPosts =
              totalPostsCount !== undefined && posts.length >= totalPostsCount;

            if (!hasLoadedAllKnownPosts && posts.length < i + 3) {
              this._loadMoreData();
            }
            break;
          }
        }
      }
    }
  }

  override async connectedCallback() {
    super.connectedCallback();
    this.addListener("yp-filter-category-change", this._categoryChanged);
    this.addListener("yp-filter-changed", this._filterChanged);
    this.addGlobalListener(
      "yp-scroll-to-post-for-group-id",
      this._boundScrollToPostForGroupId
    );
    this.addListener("refresh", this._refreshPost);
    if (this.hasUpdated && !this.posts) {
      // A viewport change can schedule a render without changing the query.
      // Give willUpdate a chance to start a new query before retrying a cancelled page.
      await this.updateComplete;
      if (this.isConnected && !this.posts && this.moreToLoad && !this.request) void this._loadMoreData();
      return;
    }
    if (this.posts) {
      const cache = window.appGlobals.cache;
      const request = cache.getCurrentPostListRequestForGroup(this.group.id);
      const cached = cache.currentPostListForGroup[this.group.id];
      if (request && request.urlWithoutOffset === this.listRequest.urlWithoutOffset &&
          request.randomSeed === this.listRequest.randomSeed && cached?.length >= this.posts.length) {
        // Detail refreshes can replace one row without changing the page length.
        this.posts = [...cached];
        this.postsCount = cache.getPostCountsForGroup(this.group.id);
        this.nextOffset = request.nextOffset ?? this.posts.length;
        this.moreToLoad = this.nextOffset < this.postsCount;
      }
      if (window.appGlobals.cache.cachedPostItem !== undefined) {
        this.scrollToPost(window.appGlobals.cache.cachedPostItem);
        window.appGlobals.cache.cachedPostItem = undefined;
      }

      if (window.appGlobals.groupLoadNewPost) {
        window.appGlobals.groupLoadNewPost = false;
        this.refreshGroupFromFilter();
      }
    }
  }

  override disconnectedCallback() {
    if (this.request) this.moreToLoad = true;
    this.postRefreshes.clear();
    this.cancelLoading();
    super.disconnectedCallback();
    this.removeListener("yp-filter-category-change", this._categoryChanged);
    this.removeListener("yp-filter-changed", this._filterChanged);
    this.removeListener("refresh", this._refreshPost);
    this.removeGlobalListener(
      "yp-scroll-to-post-for-group-id",
      this._boundScrollToPostForGroupId
    );
  }

  _selectedItemChanged(event: MouseEvent) {
    // The native link is the card's one keyboard target. Let interactive
    // descendants handle their own clicks, including modified link clicks.
    if (event.defaultPrevented || event.composedPath().some(node =>
      node instanceof Element && node.matches("a, button, input, textarea, select, video, audio, [role=button]")
    )) return;
    (event.currentTarget as YpPostCard).clickOnA();
  }

  async _refreshPost(event: CustomEvent) {
    const postId: number = event.detail.id as number;
    if (!postId || !this.posts?.some(item => item.id === postId)) return;
    const request = Symbol();
    this.postRefreshes.set(postId, request);
    const post = await window.serverApi.getPost(postId).catch(() => undefined) as YpPostData | undefined;
    // A second rating for this idea supersedes the earlier read, even if the
    // new read failed. Refreshes for other ideas are independent.
    if (this.postRefreshes.get(postId) !== request) return;
    this.postRefreshes.delete(postId);
    if (this.isConnected && post?.id === postId && this.posts?.some(item => item.id === postId)) {
      this.posts = this.posts.map(item => item.id === post.id ? post : item);
      window.appGlobals.cache.updatePostInCache(post);
    }
  }

  _getPostLink(post: YpPostData) {
    if (post) {
      if (
        post.Group &&
        post.Group.configuration &&
        post.Group.configuration.disablePostPageLink
      ) {
        return "#";
      } else if (
        post.Group &&
        post.Group.configuration &&
        post.Group.configuration.resourceLibraryLinkMode
      ) {
        return post.description.trim();
      } else {
        return "/post/" + post.id;
      }
    } else {
      console.warn("Trying to get empty post link");
      return undefined;
    }
  }

  private _getPostsRouteParams():
    | {
        filter?: string;
        categoryId?: number;
        categoryName?: string;
      }
    | undefined {
    if (!this.group) return undefined;

    const segments = window.location.pathname.split("/").filter(Boolean);
    const groupIndex = segments.indexOf("group");
    if (groupIndex === -1) return undefined;

    const groupId = parseInt(segments[groupIndex + 1] || "");
    if (!groupId || groupId !== this.group.id) return undefined;

    const tabSegment = segments[groupIndex + 2];
    if (!this._matchesTabSegment(tabSegment)) return undefined;

    const postsSegment = segments[groupIndex + 3];
    if (postsSegment !== "posts") return undefined;

    const filterSegment = segments[groupIndex + 4];
    const categoryIdSegment = segments[groupIndex + 5];
    const categoryNameSegment = segments[groupIndex + 6];

    const params: {
      filter?: string;
      categoryId?: number;
      categoryName?: string;
    } = {};

    if (filterSegment) {
      params.filter = filterSegment;
    }

    if (categoryIdSegment && categoryIdSegment !== "null") {
      const parsed = parseInt(categoryIdSegment);
      if (!isNaN(parsed)) {
        params.categoryId = parsed;
      }
      if (categoryNameSegment) {
        try {
          params.categoryName = decodeURIComponent(categoryNameSegment);
        } catch {
          params.categoryName = categoryNameSegment;
        }
      }
    }

    return params;
  }

  private _matchesTabSegment(tabSegment?: string) {
    if (!tabSegment) return false;
    const normalized = tabSegment.toLowerCase();

    switch (this.statusFilter) {
      case "open":
        return normalized === "open";
      case "in_progress":
        return normalized === "in_progress" || normalized === "inprogress";
      case "successful":
        return normalized === "successful" || normalized === "successfull";
      case "failed":
        return normalized === "failed";
      default:
        return false;
    }
  }

  get scrollOffset() {
    const list = this.$$("ironList");
    if (list) {
      let offset = list.offsetTop;
      offset -= 75;
      if (list.offsetTop > 0 && offset > 0) {
        console.info("Post list scroll offset: " + offset);
        return offset;
      } else {
        if (this.wide) offset = 550;
        else offset = 700;

        if (this.group && this.group.configuration) {
          if (this.group.configuration.hideAllTabs) offset -= 60;
          if (this.group.configuration.hideNewPost) offset -= 100;
          if (this.group.configuration.hidePostFilterAndSearch) offset -= 100;
        }

        console.info("Post list (manual) scroll offset: " + offset);
        return offset;
      }
    } else {
      console.warn("No list for scroll offset");
      return null;
    }
  }

  _tapOnFilter() {
    window.appGlobals.activity("click", "filter");
  }

  _search() {
    window.appGlobals.activity("click", "search");
    const term = (this.$$("#searchInput") as TextField).value.trim();
    this.searchDraft = term;
    if (term && term === this.searchingFor) void this.refreshGroupFromFilter();
    else this.searchingFor = term || undefined;
  }

  buildPostsUrlPath() {
    return (this.$$("#postsFilter") as YpPostsFilter).buildPostsUrlPath();
  }

  async scrollToPost(post: YpPostData) {
    if (post && this.posts) {
      console.info("Scrolling to post: " + post.id);
      for (let i = 0; i < this.posts.length; i++) {
        if (this.posts[i].id === post.id) {
          (this.$$("#list") as LitVirtualizer | null)?.scrollToIndex(i, "center");
          break;
        }
      }
      this.fireGlobal("yp-refresh-activities-scroll-threshold");
    } else {
      console.error("No post id on goToPostId");
    }
  }

  private setGroupFilters(groupChanged: boolean) {
    const allowed = ["oldest", "newest", "top", "most_debated", "random", "alphabetical"];
    const route = this._getPostsRouteParams();
    const params = window.appGlobals.originalQueryParameters;
    this.randomSeed = Math.random();
    const category = route?.categoryId ?? Number(params?.categoryId);
    this.categoryId = Number.isSafeInteger(category) && category > 0 ? category : undefined;
    this.selectedCategoryName = route?.categoryName;
    if (params?.categoryId) params.categoryId = undefined;
    if (params?.searchingFor) {
      this.searchingFor = String(params.searchingFor).trim() || undefined;
      params.searchingFor = undefined;
    } else if (groupChanged) {
      this.searchingFor = undefined;
    }
    const config = this.group.configuration;
    const requested = route?.filter ?? config.forcePostSortMethodAs;
    if (requested && allowed.includes(requested)) {
      this.filter = requested;
    } else if (config.canAddNewPosts === false) {
      this.filter = config.canVote === false ? "top" : "random";
    } else if (groupChanged || config.canAddNewPosts || !this.filter) {
      this.filter = "newest";
    }
  }

  protected override willUpdate(changed: Map<string | number | symbol, unknown>) {
    super.willUpdate(changed);
    if (!this.group || !this.statusFilter) {
      this.cancelLoading();
      this.activeQuery = undefined;
      return;
    }
    if (changed.has("group") || changed.has("statusFilter")) {
      const previous = changed.get("group") as YpGroupData | undefined;
      this.setGroupFilters(!!previous && previous.id !== this.group.id && !changed.has("searchingFor"));
    }
    if (changed.has("searchingFor") || changed.has("group")) {
      this.searchDraft = this.searchingFor ?? "";
    }
    if (this.activeQuery !== this.queryKey) void this.refreshGroupFromFilter();
  }

  private get queryKey() {
    return JSON.stringify([
      this.group?.id, this.userId, this.filter, this.categoryId,
      this.statusFilter, this.searchingFor, this.randomSeed,
    ]);
  }

  private get listRequest(): YpCurrentPostListRequest {
    const prefix = this.userId ? `/api/users/${this.userId}/posts` : `/api/groups/${this.group.id}`;
    const urlWithoutOffset = this.searchingFor
      ? `${prefix}/search/${encodeURIComponent(this.searchingFor)}`
      : `${prefix}/posts/${encodeURIComponent(this.filter)}/${this.categoryId ?? "null"}/${encodeURIComponent(this.statusFilter)}`;
    return {
      urlWithoutOffset,
      randomSeed: this.filter === "random" && !this.searchingFor ? this.randomSeed : undefined,
    };
  }

  private cancelLoading() {
    this.request?.abort();
    this.request = undefined;
    this.moreFromScrollTriggerActive = false;
    this.loading = false;
  }

  refreshGroupFromFilter() {
    this.cancelLoading();
    this.activeQuery = this.queryKey;
    this.postRefreshes.clear();
    this.posts = undefined;
    this.postsCount = undefined;
    this.nextOffset = 0;
    this.noPosts = false;
    this.loadFailed = false;
    this.moreToLoad = true;
    return this._loadMoreData();
  }

  private retryPage() {
    this.loadFailed = false;
    this.moreToLoad = true;
    void this._loadMoreData();
  }

  async _loadMoreData() {
    if (!this.isConnected || !this.group || !this.statusFilter || !this.moreToLoad ||
        this.request || this.loadFailed || this.activeQuery !== this.queryKey) return;
    const controller = this.request = new AbortController();
    const { signal } = controller;
    const group = this.group;
    const query = this.queryKey;
    const request = this.listRequest;
    const current = () => !signal.aborted && this.isConnected && this.request === controller &&
      this.group === group && this.queryKey === query;
    this.loading = true;
    this.moreToLoad = false;
    try {
      const result = await window.serverApi.getGroupPosts(
        postsPageUrl(request, this.nextOffset), signal
      );
      if (!current()) return;
      if (!isPostsPage(result)) {
        this.loadFailed = true;
        return;
      }
      const posts = mergePosts(this.posts ?? [], result.posts);
      this.nextOffset += result.posts.length;
      this.posts = posts;
      this.postsCount = result.totalPostsCount;
      this.noPosts = posts.length === 0;
      this.moreToLoad = result.posts.length > 0 && this.nextOffset < this.postsCount;

      if (!this.userId) {
        const cache = window.appGlobals.cache;
        cache.setPostCountsForGroup(group.id, this.postsCount);
        cache.setCurrentPostListForGroup(group.id, posts, {
          ...request, nextOffset: this.moreToLoad ? this.nextOffset : this.postsCount,
        });
        cache.addPostsToCache(result.posts);
      }
      this._processCategories();
      this.fire("yp-post-count", {
        type: this.statusFilter,
        count: this.searchingFor ? undefined : this.postsCount,
      });
      this.fireGlobal("yp-refresh-activities-scroll-threshold");
    } catch (error) {
      if (current()) {
        this.loadFailed = true;
        console.warn("Unable to load ideas", error);
      }
    } finally {
      // An aborted request can settle after its replacement has already started.
      if (this.request === controller) {
        this.request = undefined;
        this.moreFromScrollTriggerActive = false;
        this.loading = false;
      }
    }
  }

  _processCategories() {
    if (this.categoryId && this.group.Categories) {
      for (let i = 0; i < this.group.Categories.length; i++) {
        if (this.group.Categories[i].id == this.categoryId) {
          this.selectedCategoryName = this.group.Categories[i].name;
          //this.$.layout.updateFilter();
        }
      }
    } else {
      this.selectedCategoryName = "categories.all";
      //this.$.layout.updateFilter();
    }
  }
}
