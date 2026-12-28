import { YpAccessHelpers } from "../common/YpAccessHelpers.js";
import { YpMediaHelpers } from "../common/YpMediaHelpers.js";
import { isPostsPage, mergePosts, postsPageUrl } from "./post-list-request.js";

import { YpCollection } from "../yp-collection/yp-collection.js";
import { nothing, html, TemplateResult, LitElement, css } from "lit";
import { customElement, property, state } from "lit/decorators.js";

//import '@material/web/navigationbar/navigation-bar.js';
//import { MdNavigationBar } from '@material/web/navigationbar/navigation-bar.js';

//import '@material/web/navigationtab/navigation-tab.js';
//import { MdNavigationTab } from '@material/web/navigationtab/navigation-tab.js';


import "@material/web/fab/fab.js";

//import '../yp-post/yp-posts-list.js';
//import '../yp-post/yp-post-card-add.js';
import { YpBaseElement } from "../common/yp-base-element.js";
import { YpFormattingHelpers } from "../common/YpFormattingHelpers.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";
import { YpPostCard } from "./yp-post-card.js";
import { YpPostRatingsInfo } from "../yp-rating/yp-post-ratings-info.js";
import { ShadowStyles } from "../common/ShadowStyles.js";
import "./yp-post-header.js";
import "./yp-post-list-gallery-item.js";
import "./yp-post-points.js";
import "./yp-post-user-images.js";
import { ifDefined } from "lit/directives/if-defined.js";

// TODO: Remove
interface AcActivity extends LitElement {
  scrollToItem(item: YpDatabaseItem): () => void;
  loadNewData(): () => void;
}

export const PostTabTypes: Record<string, number> = {
  Debate: 0,
  News: 1,
  Location: 2,
  Photos: 3,
};

@customElement("yp-post")
export class YpPost extends YpCollection {
  @property({ type: Boolean })
  isAdmin = false;

  @property({ type: Boolean })
  isGalleryMode = false;

  @property({ type: Boolean })
  disableNewPosts = false;

  @property({ type: String })
  currentPage: string | undefined;

  @property({ type: Object })
  post: YpPostData | undefined = undefined;

  @property({ type: Number })
  scrollToPointId: number | undefined = undefined;

  @property({ type: String })
  debateCount: string | undefined = undefined;

  @property({ type: String })
  photosCount: string | undefined = undefined;

  @property({ type: Number })
  currentPostIndex: number | undefined = undefined;

  @property({ type: Number })
  totalPosts: number | undefined = undefined;

  @property({ type: String })
  postPositionCounter = "";

  private readonly _boundDocumentKeydown = (event: KeyboardEvent) =>
    this.handleKeydown(event);

  private readonly _boundGoToNextPost = () => this.goToNextPost();

  private readonly _boundGoToPreviousPost = () => this.goToPreviousPost();

  @state()
  private loadingMoreGroupPosts = false;

  @state()
  private loadingDirectPostNavigation = false;

  @state()
  private directPostNavigationInfo: YpPostNavigationInfo | undefined;

  private directPostNavigationPostId: number | undefined;

  private directPostNavigationRequestSerial = 0;

  private useDirectNavigationContextForNextPost = false;

  override scrollToCollectionItemSubClass(): void {
    this.scrollToPointId = undefined;
  }

  constructor() {
    super("post", null, "lightbulb_outline", "post.create");
  }

  scrollToCollection_processIncomingPostItemSubClass() {
    //TODO: Do we need this
  }

  override setupTheme() {
    try {
      const group = this.post!.Group;
      if (group.configuration && group.configuration?.theme) {
        if (group.configuration?.inheritThemeFromCommunity && group.Community) {
          window.appGlobals.theme.setTheme(
            undefined,
            group.Community.configuration
          );
        } else {
          window.appGlobals.theme.setTheme(undefined, group.configuration);
        }
      } else if (
        group.configuration &&
        group.configuration?.themeOverrideColorPrimary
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

  static override get styles() {
    return [
      super.styles,
      css`
        .outerFrameContainer {
          box-sizing: border-box;
          max-width: 1100px;
          width: 100%;
          background-color: var(--md-sys-color-surface);
          margin: 0 auto;
          padding: 32px;
        }

        .outerFrameContainer[for-agent-bundle] {
          margin-top: 48px;
        }

        .frameContainer {
          box-sizing: border-box;
          max-width: 1036px;
          width: 100%;
          margin-bottom: 32px;
          padding: 32px;
          border-radius: 4px;
          border: 1px solid var(--md-sys-color-outline);
          position: relative;
          background-color: var(--md-sys-color-surface);
        }

        .dividerLine {
          opacity: 0.3;
          max-width: 88%;
        }

        .mapContainer {
          max-width: 1080px;
          width: 100%;
          height: 520px;
          margin: 32px auto 0;
        }

        .mapContainer lit-google-map {
          display: block;
          width: 100%;
          height: 100%;
        }

        .arrowNavigation {
          --md-filled-tonal-icon-button-container-width: 44px;
          --md-filled-tonal-icon-button-container-height: 44px;
          --md-filled-tonal-icon-button-icon-size: 28px;
        }

        /* Only float the controls when the frame has real side gutters. */
        @media (min-width: 1216px) {
          .arrowNavigation {
            position: fixed;
            top: 50%;
            transform: translateY(-50%);
            z-index: 20;
            --md-filled-tonal-icon-button-container-width: 64px;
            --md-filled-tonal-icon-button-container-height: 64px;
            --md-filled-tonal-icon-button-icon-size: 40px;
          }
          .leftArrowNavigationButton { inset-inline-start: calc(50% - 600px); }
          .rightArrowNavigationButton { inset-inline-end: calc(50% - 600px); }
        }

        md-tabs {
          margin-top: 32px;
          width: 100%;
          max-width: 100%;
        }

        .dividerLine {
          border-top: 1px solid var(--md-sys-color-outline);
          margin-top: 32px;
          margin-bottom: 16px;
        }

        ac-activities {
          padding-top: 8px;
        }

        yp-post-user-images {
          padding-top: 32px;
        }

        @media (max-width: 960px) {
          .outerFrameContainer { padding: 32px 0 0; }
          .frameContainer { margin: 0; padding: 0; border-radius: 0; border: none; }
          .mapContainer { height: 320px; margin-top: 24px; }
          md-tabs { margin-top: 20px; }
          md-tabs md-secondary-tab {
            flex: 1 0 auto;
            box-sizing: border-box;
            width: auto;
            padding-inline: clamp(6px, 2vw, 16px);
          }
        }
        @media (max-width: 480px) {
          md-tabs md-icon { display: none; }
        }

        [hidden] {
          display: none !important;
        }
      `,
    ];
  }

  get leftArrowDisabled() {
    if (!this.post) {
      return true;
    }

    const directNavigation = this.directPostNavigationForCurrentPost;
    if (directNavigation) {
      return !directNavigation.previousPostId;
    } else if (this.hasActiveDirectPostNavigationContext) {
      return true;
    }

    if (
      window.appGlobals.cache.getPreviousPostInGroupList(
        this.post.group_id,
        this.post.id
      )
    ) {
      return false;
    } else {
      return true;
    }
  }

  get rightArrowDisabled() {
    if (!this.post || this.loadingMoreGroupPosts) {
      return true;
    }

    const directNavigation = this.directPostNavigationForCurrentPost;
    if (directNavigation) {
      return !directNavigation.nextPostId;
    } else if (this.hasActiveDirectPostNavigationContext) {
      return true;
    }

    if (
      window.appGlobals.cache.getNextPostInGroupList(
        this.post.group_id,
        this.post.id
      )
    ) {
      return false;
    } else {
      return !this.canLoadMorePostsForCurrentGroupList;
    }
  }

  get directPostNavigationForCurrentPost() {
    if (
      this.post &&
      this.directPostNavigationInfo &&
      this.directPostNavigationPostId === this.post.id &&
      this.directPostNavigationInfo.context.groupId === this.post.group_id
    ) {
      return this.directPostNavigationInfo;
    } else {
      return undefined;
    }
  }

  get hasActiveDirectPostNavigationContext() {
    return !!(
      this.post &&
      this.directPostNavigationInfo &&
      this.directPostNavigationInfo.context.groupId === this.post.group_id
    );
  }

  get canLoadMorePostsForCurrentGroupList() {
    if (!this.post) {
      return false;
    }

    const groupId = this.post.group_id;
    const cache = window.appGlobals.cache;
    const posts = cache.currentPostListForGroup[groupId];
    const totalPostsCount = cache.getPostCountsForGroup(groupId);
    const currentPostIndex = cache.getPostPositionInTheGroupList(
      groupId,
      this.post.id
    );

    return (
      !!posts &&
      !!cache.getCurrentPostListRequestForGroup(groupId) &&
      totalPostsCount !== undefined &&
      (cache.getCurrentPostListRequestForGroup(groupId)?.nextOffset ?? posts.length) < totalPostsCount &&
      currentPostIndex === posts.length - 1
    );
  }

  get bothArrowsDisabled() {
    if (this.leftArrowDisabled && this.rightArrowDisabled) {
      return true;
    } else {
      return false;
    }
  }

  handleKeydown(event: KeyboardEvent) {
    if (!this.post || this.isEditingPost || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }

    if (!this.isPostPage) {
      return;
    }

    const eventPath = event.composedPath();

    if (this._isInteractiveKeyTarget(eventPath)) {
      return;
    }

    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (eventPath.some(node => node instanceof HTMLElement && node.matches(
        "md-tabs, [role=tablist], [role=slider], md-menu, md-outlined-select, md-filled-select, audio, video"
      ))) return;
      const previous = (event.key === "ArrowLeft") !== this.rtl;
      if (previous ? this.leftArrowDisabled : this.rightArrowDisabled) return;
      event.preventDefault();
      if (previous) this.goToPreviousPost();
      else this.goToNextPost();
    } else if (event.key === "Escape") {
      if (window.location.pathname.indexOf("/edit") === -1) {
        event.preventDefault();
        event.stopPropagation();
        YpNavHelpers.redirectTo("/group/" + this.post.group_id);
      }
    }
  }

  private _isInteractiveKeyTarget(path: EventTarget[]): boolean {
    const interactiveRoles = new Set(["textbox", "combobox", "spinbutton"]);
    const interactiveTags = new Set([
      "INPUT",
      "TEXTAREA",
      "SELECT",
      "MD-OUTLINED-TEXT-FIELD",
      "MD-FILLED-TEXT-FIELD",
      "MD-TEXT-FIELD",
      "MD-SELECT",
      "MD-COMBOBOX",
      "MD-AUTOCOMPLETE",
      "MD-DIALOG",
      "DIALOG",
      "YP-SHARE-MENU",
    ]);

    return path.some((node) => {
      if (!(node instanceof HTMLElement)) {
        return false;
      }

      if (node.isContentEditable) {
        return true;
      }

      if (interactiveTags.has(node.tagName)) {
        return true;
      }

      const role = node.getAttribute("role");
      return !!(role && interactiveRoles.has(role.toLowerCase()));
    });
  }

  renderPostStaticHeader() {
    return html`
      <yp-post-header
        ?hasNoLeftRightButtons="${this.bothArrowsDisabled}"
        onlyRenderTopActionBar
        .postPositionCounter="${this.postPositionCounter}"
        .post="${this.post!}"
      >${this.renderNavigationButtons()}</yp-post-header>
    `;
  }

  renderPostHeader() {
    return html`
      <yp-post-header
        hideTopActionBar
        id="postCard"
        .post="${this.post!}"
        @refresh="${this._getPost}"
      ></yp-post-header>
    `;
  }

  renderGalleryHeader() {
    return html`
      <yp-post-list-gallery-item
        description-open
        .post="${this.post!}"
      ></yp-post-list-gallery-item>
    `;
  }

  renderPostTabs() {
    if (this.post && !this.post.Group.configuration?.hideAllTabs) {
      return html`
        <md-tabs
          @change="${this._selectTab}"
          .activeTabIndex="${this.selectedTab}"
        >
          <md-secondary-tab ?has-static-theme="${this.hasStaticTheme}"
            >${this.tabDebateCount}<md-icon slot="icon"
              >lightbulb_outline</md-icon
            ></md-secondary-tab
          >

          ${this.renderNewsAndMapTabs()}
          <md-secondary-tab ?has-static-theme="${this.hasStaticTheme}"
            >${this.tabPhotosCount}<md-icon slot="icon"
              >photo_camera</md-icon
            ></md-secondary-tab
          >
        </md-tabs>
      `;
    } else {
      return html`<md-divider class="dividerLine"></md-divider>`;
    }
  }

  renderCurrentPostTabPage(): TemplateResult | undefined {
    let page: TemplateResult | undefined;

    if (this.post) {
      switch (this.selectedTab) {
        case PostTabTypes.Debate:
          page = html`<yp-post-points
            id="pointsSection"
            role="main"
            aria-label="${this.t("debate")}"
            ?isPostPage="${this.isPostPage}"
            ?isAdmin="${this.isAdmin}"
            .post="${this.post}"
            .scrollToId="${this.scrollToPointId}"
          ></yp-post-points>`;
          break;
        case PostTabTypes.News:
          page = html`<ac-activities
            id="postNews"
            .selectedTab="${this.selectedTab}"
            .disableNewPosts="${this.disableNewPosts}"
            .postGroupId="${this.post!.group_id}"
            .postId="${this.post!.id}"
          ></ac-activities>`;
          break;
        case PostTabTypes.Location:
          page = !this.post.location
            ? html`<p role="status">${this.t("post.noLocation")}</p>`
            : !window.appGlobals.googleMapsApiKey
            ? html`<p><bdi>${this.post.location.latitude}, ${this.post.location.longitude}</bdi></p>`
            : this.views.render("lit-google-map", () => import("lit-google-map"), html`<div
                class="mapContainer shadow-elevation-4dp shadow-transition"
              >
                <lit-google-map
                  additionalMapOptions="{'keyboardShortcuts':false}"
                  api-key="${ifDefined(window.appGlobals.googleMapsApiKey)}"
                  id="map"
                  libraries="places"
                  class="map"
                  .styles="${[]}"
                  .mapType="${this.post.location.mapType || "roadmap"}"
                  .zoom="${this.post.location.map_zoom || 15}"
                  fit-to-markers
                >
                  <lit-google-map-marker
                    slot="markers"
                    .latitude="${this.post.location.latitude}"
                    .longitude="${this.post.location.longitude}"
                    id="marker"
                  ></lit-google-map-marker>
                </lit-google-map>
              </div>`);
          break;
        case PostTabTypes.Photos:
          page = html` <div class="layout horizontal center-center">
            <yp-post-user-images .post="${this.post}"></yp-post-user-images>
          </div>`;
          break;
      }
    }

    return page;
  }

  goToPreviousPost() {
    if (this.post) {
      const directPreviousPostId =
        this.directPostNavigationForCurrentPost?.previousPostId;
      if (this.hasActiveDirectPostNavigationContext) {
        if (directPreviousPostId) {
          this.useDirectNavigationContextForNextPost = true;
          YpNavHelpers.goToPost(
            directPreviousPostId,
            undefined,
            undefined,
            undefined,
            true
          );
          this.fireGlobal("yp-scroll-to-post-for-group-id", {
            groupId: this.post.group_id,
            postId: directPreviousPostId,
          });
        }
        return;
      }

      const previousPost = window.appGlobals.cache.getPreviousPostInGroupList(
        this.post.group_id,
        this.post.id
      );
      if (previousPost) {
        YpNavHelpers.goToPost(
          previousPost.id,
          undefined,
          undefined,
          undefined,
          true
        );
        window.appGlobals.cache.cachedPostItem = previousPost;
        this.fireGlobal("yp-scroll-to-post-for-group-id", {
          groupId: this.post.group_id,
          postId: previousPost.id,
        });
      } else {
        return;
      }
    }
  }

  async goToNextPost() {
    if (this.post) {
      const directNextPostId =
        this.directPostNavigationForCurrentPost?.nextPostId;
      if (this.hasActiveDirectPostNavigationContext) {
        if (directNextPostId) {
          this.useDirectNavigationContextForNextPost = true;
          YpNavHelpers.goToPost(
            directNextPostId,
            undefined,
            undefined,
            undefined,
            true
          );
          this.fireGlobal("yp-scroll-to-post-for-group-id", {
            groupId: this.post.group_id,
            postId: directNextPostId,
          });
        }
        return;
      }

      let nextPost = window.appGlobals.cache.getNextPostInGroupList(
        this.post.group_id,
        this.post.id
      );

      if (!nextPost && this.canLoadMorePostsForCurrentGroupList) {
        nextPost = await this.loadMorePostsForCurrentGroupList();
      }

      if (nextPost) {
        YpNavHelpers.goToPost(
          nextPost.id,
          undefined,
          undefined,
          undefined,
          true
        );
        window.appGlobals.cache.cachedPostItem = nextPost;
        this.fireGlobal("yp-scroll-to-post-for-group-id", {
          groupId: this.post.group_id,
          postId: nextPost.id,
        });
      } else {
        return;
      }
    }
  }

  async loadMorePostsForCurrentGroupList() {
    if (
      !this.post ||
      this.loadingMoreGroupPosts ||
      !this.canLoadMorePostsForCurrentGroupList
    ) {
      return undefined;
    }

    const groupId = this.post.group_id;
    const cache = window.appGlobals.cache;
    const posts = cache.currentPostListForGroup[groupId];
    const request = cache.getCurrentPostListRequestForGroup(groupId);

    if (!posts || !request) {
      return undefined;
    }

    this.loadingMoreGroupPosts = true;

    try {
      const offset = request.nextOffset ?? posts.length;
      const postId = this.post.id;
      const page = await window.serverApi.getGroupPosts(postsPageUrl(request, offset));
      if (isPostsPage(page) && this.post?.id === postId && this.post.group_id === groupId &&
          cache.getCurrentPostListRequestForGroup(groupId) === request &&
          cache.currentPostListForGroup[groupId] === posts) {
        cache.setPostCountsForGroup(groupId, page.totalPostsCount);
        const mergedPosts = mergePosts(posts, page.posts);
        cache.setCurrentPostListForGroup(groupId, mergedPosts, {
          ...request,
          nextOffset: page.posts.length ? offset + page.posts.length : page.totalPostsCount,
        });
        cache.addPostsToCache(page.posts);

        this.updatePostPosition(mergedPosts);
        this.setPostPositionCounter();
        this.requestUpdate();

        return cache.getNextPostInGroupList(groupId, this.post.id);
      }
    } finally {
      this.loadingMoreGroupPosts = false;
      this.requestUpdate();
    }

    return undefined;
  }

  renderNavigationButtons() {
    if (this.bothArrowsDisabled) return nothing;
    return html`
      <md-filled-tonal-icon-button slot="previous"
        .disabled=${this.leftArrowDisabled}
        @click=${this.goToPreviousPost}
        class="arrowNavigation leftArrowNavigationButton"
        title=${this.t("previousPost")} aria-label=${this.t("previousPost")}
      >
        <md-icon>${this.rtl ? "keyboard_arrow_right" : "keyboard_arrow_left"}</md-icon>
      </md-filled-tonal-icon-button>
      <md-filled-tonal-icon-button slot="next"
        .disabled=${this.rightArrowDisabled}
        @click=${this.goToNextPost}
        class="arrowNavigation rightArrowNavigationButton"
        title=${this.t("nextPost")} aria-label=${this.t("nextPost")}
      >
        <md-icon>${this.rtl ? "keyboard_arrow_left" : "keyboard_arrow_right"}</md-icon>
      </md-filled-tonal-icon-button>
    `;
  }

  private _isEditRoute(route: string | undefined) {
    return !!route && (route.endsWith("/edit") || route.endsWith("/edit/"));
  }

  get isEditingPost() {
    return this._isEditRoute(this.subRoute);
  }

  get forAgentBundle() {
    return window.appGlobals.originalQueryParameters.forAgentBundle;
  }

  override render() {
    //TODO: Bottom add new post button
    if (this.post && !this.isEditingPost) {
      return html`
        <div ?for-agent-bundle="${this.forAgentBundle}" class="layout vertical center-center outerFrameContainer">
          <div class="frameContainer">
            <div class="layout vertical">
              ${this.renderPostStaticHeader()}
              ${this.isGalleryMode
                ? this.renderGalleryHeader()
                : this.renderPostHeader()}
            </div>
            <div class="layout vertical center-center">
              ${this.renderPostTabs()}
            </div>
            ${this.renderCurrentPostTabPage()}
            ${!this.disableNewPosts &&
            this.post &&
            !this.post.Group.configuration?.hideNewPost &&
            !this.post.Group.configuration?.hideNewPostOnPostPage
              ? html``
              : nothing}
          </div>
        </div>
      `;
    } else if (this.post) {
      return this.views.render("yp-post-edit", () => import("./yp-post-edit.js"), html`
        <yp-post-edit
          disableDialog
          .new="${false}"
          .post="${this.post}"
          .group="${this.post.Group}"
        ></yp-post-edit>
      `);
    } else {
      return html``;
    }
  }

  get tabDebateCount(): string {
    const labelTranslation = this.t("post.tabs.debate");

    if (this.debateCount) {
      return `${labelTranslation} (${this.debateCount})`;
    } else {
      return labelTranslation;
    }
  }

  get tabPhotosCount(): string {
    const labelTranslation = this.t("post.tabs.photos");

    if (this.photosCount) {
      return `${labelTranslation} (${this.photosCount})`;
    } else {
      return `${labelTranslation}`;
    }
  }

  _selectedTabChanged() {
    //TODO: Make sure to polyfill Object.keys IE11
    if (this.selectedTab) {
      const tabKeys = Object.keys(PostTabTypes);
      const tabName = tabKeys[this.selectedTab]?.toLowerCase();

      if (this.post) {
        //YpNavHelpers.redirectTo('/post/' + this.post.id + '/' + tabName);
      }

      if (tabName) {
        window.appGlobals.activity("open", "post_tab_" + tabName, "", {
          id: this.collectionId,
          modelType: "post",
        });
      }
    } else {
      console.debug("No selected tab");
    }
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);

    if (changedProperties.has("selectedTab")) {
      this._selectedTabChanged();
    }

    if (changedProperties.has("subRoute")) {
      const previousSubRoute = changedProperties.get("subRoute") as
        | string
        | undefined;
      if (this._isEditRoute(previousSubRoute) && !this.isEditingPost) {
        this._getPost();
      }
    }

    if (changedProperties.has("post") && this.post) {
      this.setPostPositionCounter();
    }
  }

  get isPostPage(): boolean {
    return this.currentPage === "post";
  }

  _newPost() {
    window.appGlobals.activity("open", "newPost");
    this.fire("yp-new-post", { group: this.post!.Group });
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addListener("yp-debate-info", this._updateDebateInfo);
    this.addListener("yp-post-image-count", this._updatePostImageCount);
    document.addEventListener("keydown", this._boundDocumentKeydown);
    this.addGlobalListener("yp-go-to-next-post", this._boundGoToNextPost);
    this.addGlobalListener(
      "yp-go-to-previous-post",
      this._boundGoToPreviousPost
    );
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeListener("yp-debate-info", this._updateDebateInfo);
    this.removeListener("yp-post-image-count", this._updatePostImageCount);
    document.removeEventListener("keydown", this._boundDocumentKeydown);
    this.removeGlobalListener("yp-go-to-next-post", this._boundGoToNextPost);
    this.removeGlobalListener(
      "yp-go-to-previous-post",
      this._boundGoToPreviousPost
    );
  }

  _updatePostImageCount(event: CustomEvent) {
    const imageCount = event.detail;
    this.photosCount = YpFormattingHelpers.number(imageCount);
  }

  _updateDebateInfo(event: CustomEvent) {
    const detail = event.detail;
    if (detail.postId === this.post?.id) {
      this.debateCount = YpFormattingHelpers.number(detail.count);
    }
  }

  _mainContainerClasses() {
    if (!this.wide) {
      return "layout horizontal wrap";
    } else {
      return "layout horizontal center-center";
    }
  }

  _headerClasses() {
    if (!this.wide) {
      return "layout vertical postHeader wrap";
    } else {
      return "layout horizontal postHeader";
    }
  }

  get postName() {
    if (this.post && this.post.name) {
      return YpFormattingHelpers.truncate(
        YpFormattingHelpers.trim(this.post.name),
        200
      );
    } else {
      return "";
    }
  }

  get postDescription() {
    if (this.post && this.post.description) {
      return YpFormattingHelpers.truncate(
        YpFormattingHelpers.trim(this.post.description),
        10000,
        "..."
      );
    } else {
      return "";
    }
  }

  override async getCollection() {
    console.warn("Trying to get collection in post");
  }

  async _getPost(event?: Event) {
    if (!this.isConnected) return;
    if (this.collectionId) {
      const source = event?.composedPath()[0];
      if (source instanceof YpPostRatingsInfo) {
        const current = this.post;
        if (source.post !== current || current?.id !== this.collectionId) return;
        // A rating save can finish after Back. Keep the shared row current
        // without turning this into a route load or remounting the debate.
        const cache = window.appGlobals.cache;
        await cache.refreshPostRatings(current.id,
          () => window.serverApi.getCollection(this.collectionType, current.id),
          post => {
            if (this.post === current && this.collectionId === current.id &&
                (!this.isConnected || this._isCurrentCollection(current.id))) {
              cache.updatePostRatings(current, post);
            }
          });
        return;
      }
      const request = this._beginCollectionRequest();
      this.post = undefined;
      try {
        const post = (await window.serverApi.getCollection(
          request.type,
          request.id
        )) as YpPostData | undefined;
        if (!this._isCurrentCollectionRequest(request) || post?.id !== request.id) return;
        this.post = post;
        window.appGlobals.cache.updatePostInCache(post);
        this._collectionAccessChanged = false;
        this.setupTheme();
        this._processIncomingPost();
        this._getHelpPages("group", post.group_id);

        if (this._isCurrentCollectionRequest(request) && post.Group.Community?.Domain) {
          window.appGlobals.setCurrentDomain(post.Group.Community.Domain);
        }
      } finally {
        this._finishCollectionRequest(request);
      }
    } else {
      console.error("No collection id for _getPost");
    }
  }

  override collectionIdChanged() {
    this._invalidateCollectionRequest();
    if (!this.isConnected) return;
    if (this.collectionId) {
      const cachedItem = this._collectionAccessChanged ? undefined : window.appGlobals.cache.cachedPostItem;
      if (cachedItem && cachedItem.id == this.collectionId) {
        this.post = cachedItem;
        window.appGlobals.cache.addPostsToCacheLater([cachedItem]);
        this._processIncomingPost();
        console.debug("Got post from single item cache");
      } else if (!this._collectionAccessChanged && window.appGlobals.cache.getPostFromCache(this.collectionId)) {
        this.post = window.appGlobals.cache.getPostFromCache(this.collectionId);
        this._processIncomingPost();
        console.debug(
          "Got post from post multi cache possibly from recommendations"
        );
      } else {
        console.debug("Got post from server not cache");
        this.post = undefined;
        this._getPost();
      }
    }
  }

  _processIncomingPost() {
    if (this.post) {
      this.debateCount = YpFormattingHelpers.number(this.post.counter_points);
      this.refresh();

      // Check if the posts list for the group is already in the cache
      const postsList =
        window.appGlobals.cache.currentPostListForGroup[this.post.group_id];
      const useDirectNavigationContext =
        this.useDirectNavigationContextForNextPost &&
        this.hasActiveDirectPostNavigationContext;
      this.useDirectNavigationContextForNextPost = false;

      if (
        !useDirectNavigationContext &&
        this.postIsInCachedGroupList(postsList)
      ) {
        // Use the cached list to calculate the position
        this.directPostNavigationInfo = undefined;
        this.directPostNavigationPostId = undefined;
        this.updatePostPosition(postsList!);
      } else {
        this.currentPostIndex = undefined;
        this.totalPosts = undefined;
        this.postPositionCounter = "";
        this.fetchDirectPostNavigation();
      }

      window.appGlobals.recommendations.getNextRecommendationForGroup(
        this.post.group_id,
        this.post.id,
        this._processRecommendation.bind(this)
      );

      this.isAdmin = YpAccessHelpers.checkPostAdminOnlyAccess(this.post);
      this.isGalleryMode =
        !!(
          this.post.Group &&
          this.post.Group.configuration &&
          this.post.Group.configuration.galleryMode
        );
    } else {
      console.error("Trying to refresh without post");
    }
  }

  postIsInCachedGroupList(postsList: YpPostData[] | undefined) {
    return !!(
      this.post &&
      postsList &&
      postsList.length > 0 &&
      window.appGlobals.cache.getPostPositionInTheGroupList(
        this.post.group_id,
        this.post.id
      ) > -1
    );
  }

  directPostNavigationRequestParams() {
    const context = this.directPostNavigationInfo?.context;

    if (context && this.post && context.groupId === this.post.group_id) {
      return {
        filter: context.filter,
        status: context.statusFilter,
        categoryId: context.categoryId,
        randomSeed: context.randomSeed,
      };
    } else {
      return undefined;
    }
  }

  async fetchDirectPostNavigation() {
    if (!this.post) {
      return;
    }

    const postId = this.post.id;
    const requestSerial = ++this.directPostNavigationRequestSerial;
    const requestParams = this.directPostNavigationRequestParams();

    this.loadingDirectPostNavigation = true;

    try {
      const navigationInfo = (await window.serverApi.getPostNavigation(
        postId,
        requestParams
      )) as YpPostNavigationInfo | void;

      if (
        requestSerial !== this.directPostNavigationRequestSerial ||
        !this.post ||
        this.post.id !== postId ||
        !navigationInfo
      ) {
        return;
      }

      const postsList =
        window.appGlobals.cache.currentPostListForGroup[this.post.group_id];

      if (!requestParams && this.postIsInCachedGroupList(postsList)) {
        this.directPostNavigationInfo = undefined;
        this.directPostNavigationPostId = undefined;
        this.updatePostPosition(postsList!);
        this.setPostPositionCounter();
        return;
      }

      this.directPostNavigationInfo = navigationInfo;
      this.directPostNavigationPostId = postId;
      this.currentPostIndex = navigationInfo.currentPostIndex;
      this.totalPosts = navigationInfo.totalPostsCount;

      this.setPostPositionCounter();
    } catch (error) {
      console.error("Error fetching direct post navigation", error);
    } finally {
      if (requestSerial === this.directPostNavigationRequestSerial) {
        this.loadingDirectPostNavigation = false;
        this.requestUpdate();
      }
    }
  }

  updatePostPosition(postsList: YpPostData[]) {
    const index = window.appGlobals.cache.getPostPositionInTheGroupList(
      this.post!.group_id,
      this.post!.id
    );
    const totalPostsCount = window.appGlobals.cache.getPostCountsForGroup(
      this.post!.group_id
    );

    if (index !== -1) {
      this.currentPostIndex = index + 1; // Adjust for 0-based index
      this.totalPosts = totalPostsCount ?? postsList.length;
    } else {
      // Post not found in the list
      this.currentPostIndex = undefined;
      this.totalPosts = totalPostsCount ?? postsList.length;
    }
  }

  /*async fetchPostsListForGroup(groupId) {
    // Check again to ensure posts are not already in cache
    const cachedPosts = window.appGlobals.cache.currentPostListForGroup[groupId];
    if (cachedPosts && cachedPosts.length > 0) {
      // Posts are already in cache, no need to fetch
      this.updatePostPosition(cachedPosts);
      return;
    }

    try {
      const postsList = await window.serverApi.getPostsForGroup(groupId);
      if (postsList && postsList.length > 0) {
        window.appGlobals.cache.setCurrentPostListForGroup(groupId, postsList);
        // After fetching, update the post position
        this.updatePostPosition(postsList);
      }
    } catch (error) {
      console.error("Error fetching posts list for group:", error);
    }
  }*/

  setPostPositionCounter() {
    if (this.currentPostIndex !== undefined && this.totalPosts !== undefined) {
      this.postPositionCounter = `${this.currentPostIndex} / ${this.totalPosts}`;
    } else {
      this.postPositionCounter = "";
    }
  }

  _processRecommendation(recommendedPost: YpPostData) {
    if (recommendedPost && this.post) {
      let postName = recommendedPost.name;
      if (this.wide) {
        postName = YpFormattingHelpers.truncate(postName, 60);
      } else {
        postName = YpFormattingHelpers.truncate(postName, 30);
      }

      this.fire("yp-set-next-post", {
        currentPostId: this.post.id,
        goForwardToPostId: recommendedPost.id,
        goForwardPostName: postName,
      });
    } else if (this.post) {
      this.fire("yp-set-next-post", {
        currentPostId: this.post.id,
        goForwardToPostId: null,
        goForwardPostName: null,
      });
      //console.log("Not recommended post");
    }
  }

  override refresh() {
    if (this.post) {
      if (
        this.post.Group.configuration &&
        this.post.Group.configuration?.canAddNewPosts != undefined
      ) {
        if (this.post.Group.configuration?.canAddNewPosts === true) {
          this.disableNewPosts = false;
        } else {
          this.disableNewPosts = true;
        }
      } else {
        this.disableNewPosts = false;
      }

      if (this.post.Group.Community) {
        window.appGlobals.analytics.setCommunityAnalyticsTracker(
          this.post.Group.Community.google_analytics_code
        );

        if (this.post.Group.Community.configuration) {
          window.appGlobals.analytics.setCommunityPixelTracker(
            this.post.Group.Community.configuration.facebookPixelId
          );
        }

        if (
          this.post.Group.Community.configuration &&
          this.post.Group.Community.configuration.customSamlLoginMessage
        ) {
          window.appGlobals.currentSamlLoginMessage =
            this.post.Group.Community.configuration.customSamlLoginMessage;
        } else {
          window.appGlobals.currentSamlLoginMessage = undefined;
        }
      } else {
        console.error("No community!");
      }

      window.appGlobals.setAnonymousGroupStatus(this.post.Group);
      window.appGlobals.setRegistrationQuestionGroup(this.post.Group);

      if (
        this.post.Group.configuration &&
        this.post.Group.configuration?.defaultLocale != null
      ) {
        window.appGlobals.changeLocaleIfNeeded(
          this.post.Group.configuration?.defaultLocale
        );
      }

      if (
        this.post.Group.configuration &&
        this.post.Group.configuration?.locationHidden != undefined
      ) {
        this.locationHidden = this.post.Group.configuration?.locationHidden;
      } else {
        this.locationHidden = false;
      }

      this.fire("yp-change-header", {
        headerTitle: YpFormattingHelpers.truncate(this.post.Group.name, 80),
        documentTitle: this.post.name,
        headerDescription: "", //this.truncate(this.post.Group.objectives,45),
        backPath: "/group/" + this.post.group_id,
        backListItem: this.post,
        hideHelpIcon:
          this.post.Group.configuration &&
          this.post.Group.configuration?.hideHelpIcon
            ? true
            : null,
        useInfoIconInsteadOfHelpIcon:
          this.post.Group.configuration &&
          this.post.Group.configuration?.useInfoIconInsteadOfHelpIcon
            ? true
            : null,
      });

      if (
        this.post.Group.configuration &&
        this.post.Group.configuration?.disableFacebookLoginForGroup === true
      ) {
        window.appGlobals.disableFacebookLoginForGroup = true;
      } else {
        window.appGlobals.disableFacebookLoginForGroup = false;
      }

      this.fire("yp-set-home-link", {
        type: "group",
        id: this.post.Group.id,
        name: this.post.Group.name,
      } as YpHomeLinkData);

      if (
        this.post.Group &&
        this.post.Group.Community &&
        this.post.Group.Community.configuration &&
        this.post.Group.Community.configuration.signupTermsPageId &&
        this.post.Group.Community.configuration.signupTermsPageId != -1
      ) {
        window.appGlobals.signupTermsPageId =
          this.post.Group.Community.configuration.signupTermsPageId;
      } else {
        window.appGlobals.signupTermsPageId = undefined;
      }

      window.appGlobals.currentGroup = this.post.Group;

      if (
        (this.post.Group.configuration &&
          this.post.Group.configuration?.forceSecureSamlLogin &&
          !YpAccessHelpers.checkGroupAccess(this.post.Group)) ||
        (this.post.Group.Community &&
          this.post.Group.Community.configuration &&
          this.post.Group.Community.configuration.forceSecureSamlLogin &&
          !YpAccessHelpers.checkCommunityAccess(this.post.Group.Community))
      ) {
        window.appGlobals.currentForceSaml = true;
      } else {
        window.appGlobals.currentForceSaml = false;
      }

      if (
        (this.post.Group.configuration &&
          this.post.Group.configuration?.forceSecureSamlLogin) ||
        (this.post.Group.Community &&
          this.post.Group.Community.configuration &&
          this.post.Group.Community.configuration.forceSecureSamlLogin)
      ) {
        window.appGlobals.currentForceSaml = true;
      } else {
        window.appGlobals.currentForceSaml = false;
      }

      if (
        this.post.Group.Community &&
        this.post.Group.Community.configuration &&
        this.post.Group.Community.configuration.customSamlDeniedMessage
      ) {
        window.appGlobals.currentSamlDeniedMessage =
          this.post.Group.Community.configuration.customSamlDeniedMessage;
      } else {
        window.appGlobals.currentSamlDeniedMessage = undefined;
      }

      if (
        this.post.Group.configuration &&
        this.post.Group.configuration?.maxNumberOfGroupVotes
      ) {
        window.appUser.calculateVotesLeftForGroup(this.post.Group);
      }
    }
  }
}
