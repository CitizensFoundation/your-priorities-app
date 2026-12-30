import { html, css, nothing } from 'lit';
import { property, customElement, state } from 'lit/decorators.js';

import { YpBaseElement } from '../common/yp-base-element.js';

import { LazyViews } from '../common/LazyViews.js';
import { ideaHref } from './idea-link.js';
import '@material/web/button/text-button.js';
import './yp-post-card.js';

import { ShadowStyles } from '../common/ShadowStyles.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { YpFormattingHelpers } from '../common/YpFormattingHelpers.js';

@customElement('yp-post-map')
export class YpPostMap extends YpBaseElement {
  @property({ type: Array })
  posts: Array<YpPostData> | undefined;

  @property({ type: Number })
  groupId: number | undefined;

  @property({ type: Number })
  communityId: number | undefined;

  @property({ type: Boolean })
  noPosts = false;

  @property({ type: Object })
  selectedPost: YpPostData | undefined;

  @property({ type: Number })
  collectionId!: number

  @property({ type: String })
  collectionType!: string

  @state() private failed = false;
  @state() private loading = false;
  private request?: AbortController;
  private readonly views = new LazyViews(this);

  override updated(changed: Map<string | number | symbol, unknown>) {
    super.updated(changed);
    if (["collectionId", "collectionType", "groupId", "communityId"].some(key => changed.has(key))) {
      void this.loadLocations();
    }
  }

  static override get styles() {
    return [
      super.styles,
      ShadowStyles,
      css`
        :host {
          display: block;
          width: 100%;
          height: 100%;
        }

        .mapContainer {
          width: min(100%, 1080px);
          height: clamp(14rem, 65vh, 56rem);
          margin-block: 1rem 3rem;
        }
        #map { width: 100%; height: 100%; }
        .places, [role=status], [role=alert] {
          margin: 1rem;
          overflow-wrap: anywhere;
        }
        .places a { color: var(--md-sys-color-primary); }
        .places li { margin-block-end: 0.75rem; }
        .places bdi { display: block; }
      `,
    ];
  }

  getInfoCardDescription(post: YpPostData) {
    const plainDescription = (post.description || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return YpFormattingHelpers.truncate(plainDescription, 140);
  }

  getPostLink(post: YpPostData) {
    return ideaHref(post);
  }

  getInfoCardStyle() {
    return `
      display: block;
      box-sizing: border-box;
      width: 240px;
      padding: 14px 16px 16px;
      color: var(--md-sys-color-on-surface, #1f1f1f);
      text-decoration: none;
      font-family: var(--yp-font-family, var(--md-ref-typeface-plain, sans-serif));
    `;
  }

  renderInfoCardContent(post: YpPostData, description: string) {
    return html`
      <div
        style="
          font-size: 16px;
          font-weight: 700;
          line-height: 1.25;
          margin-bottom: 8px;
        "
      >
        ${post.name}
      </div>
      ${description
        ? html`
            <div
              style="
                color: var(--md-sys-color-on-surface-variant, #555);
                font-size: 13px;
                line-height: 1.35;
              "
            >
              ${description}
            </div>
          `
        : nothing}
    `;
  }

  renderInfoCard(post: YpPostData) {
    const description = this.getInfoCardDescription(post);
    const postLink = this.getPostLink(post);

    return post
      ? postLink
        ? html`
          <a
            href="${postLink}"
            style="${this.getInfoCardStyle()}"
          >
            ${this.renderInfoCardContent(post, description)}
          </a>
        `
        : html`
          <div style="${this.getInfoCardStyle()}">
            ${this.renderInfoCardContent(post, description)}
          </div>
        `
      : nothing;
  }

  override render() {
    if (this.failed) return html`<div role="alert">
      ${this.t("loadIdeasFailed")}
      <md-text-button class="retry" @click=${this.loadLocations}>${this.t("retryAction")}</md-text-button>
    </div>`;
    if (this.loading) return html`<p role="status">${this.t("Loading")}</p>`;
    if (this.noPosts) return html`<p role="status">${this.t("posts.noMapPosts")}</p>`;
    if (!this.posts?.length) return nothing;
    if (!window.appGlobals.googleMapsApiKey) {
      return html`<ul class="places">
        ${this.posts.map(post => html`<li>
          <a href=${ifDefined(ideaHref(post))}>${post.name}</a>
          <bdi>${post.location.latitude}, ${post.location.longitude}</bdi>
        </li>`)}
      </ul>`;
    }
    return this.views.render("lit-google-map", () => import("lit-google-map"), html`
      <div class="layout vertical center-center">
        <div id="mapContainer" class="mapContainer">
          <lit-google-map id="map" version="weekly" api-key=${window.appGlobals.googleMapsApiKey}
            .styles=${[]} fit-to-markers>
            ${this.posts.map(post => html`
              <lit-google-map-marker slot="markers" .latitude=${post.location.latitude}
                .longitude=${post.location.longitude} class="marker"
                @google-map-marker-open=${() => this.markerClick(post)}>
                ${this.renderInfoCard(post)}
              </lit-google-map-marker>
            `)}
          </lit-google-map>
        </div>
      </div>`);
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener("yp-refresh-group-posts", this.loadLocations);
    if (this.hasUpdated) void this.loadLocations();
  }

  override disconnectedCallback() {
    this.request?.abort();
    this.request = undefined;
    super.disconnectedCallback();
  }

  private readonly loadLocations = async () => {
    this.request?.abort();
    const groupId = this.collectionType === "group" ? this.collectionId : this.groupId;
    const communityId = this.collectionType === "community" ? this.collectionId : this.communityId;
    const id = groupId || communityId;
    if (!id || !this.isConnected) {
      this.loading = false;
      return;
    }
    const request = this.request = new AbortController();
    this.selectedPost = undefined;
    this.posts = undefined;
    this.failed = this.noPosts = false;
    this.loading = true;
    try {
      const data = await window.serverApi.getPostLocations(
        groupId ? "groups" : "communities", id, request.signal
      );
      if (request.signal.aborted) return;
      if (!Array.isArray(data)) throw new Error("Invalid location response");
      this.posts = data.filter(post => Number.isFinite(post?.location?.latitude) &&
        Number.isFinite(post.location.longitude));
      this.noPosts = this.posts.length === 0;
    } catch {
      if (!request.signal.aborted) this.failed = true;
    } finally {
      if (this.request === request) {
        this.request = undefined;
        this.loading = false;
      }
    }
  };

  markerClick(post: YpPostData) {
    window.appGlobals.activity('clicked', 'marker');
    this.selectedPost = post;
  }
}
