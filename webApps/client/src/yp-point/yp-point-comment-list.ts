import { html, css, nothing } from 'lit';
import { property, customElement, state } from 'lit/decorators.js';

import { YpBaseElement } from '../common/yp-base-element.js';

import '../common/yp-image.js';

import '@material/web/iconbutton/icon-button.js';

import { virtualList } from "../common/virtualizer.js";
import '@material/web/button/text-button.js';

import './yp-point-comment.js';
import './yp-point-comment-edit.js';
//import { RangeChangedEvent } from '@lit-labs/virtualizer/Virtualizer.js';


@customElement('yp-point-comment-list')
export class YpPointCommentList extends YpBaseElement {
  private static regionIdCounter = 0;

  @property({ type: Array })
  comments: Array<YpPointData> | undefined;

  @property({ type: Object })
  point: YpPointData | undefined;

  @property({ type: Object })
  image: YpImageData | undefined;

  @property({ type: Boolean })
  open = false;

  @property({ type: Boolean })
  loadingList = false;

  @property({ type: Boolean })
  disableOpenClose = false;

  @property({ type: Number })
  commentsCount: number | undefined;

  @property({ type: String })
  commentType: 'points' | 'images' | undefined;

  @state() private loadFailed = false;
  private resumeLoad = false;
  private readonly commentsRegionId: string;

  constructor() {
    super();
    this.commentsRegionId = `pointCommentsRegion-${YpPointCommentList.regionIdCounter++}`;
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>): void {
    super.updated(changedProperties);

    const changedItem = changedProperties.has('point') || changedProperties.has('image');
    if (changedItem) {
      this.comments = [];
      this.commentsCount = undefined;
      this.commentType = this.point ? 'points' : this.image ? 'images' : undefined;
      this.loadFailed = false;
    }
    if (changedItem || (changedProperties.has('open') && this.open) ||
        (this.resumeLoad && this.isConnected)) {
      void this.refresh();
    }
  }

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          width: 100%;
        }

        yp-point-comment-edit {
          width: 100%;
        }

        lit-virtualizer {
          max-height: 500px;
          width: 550px;
          text-align: left !important;
          padding: 16px;
          --lit-virtualizer-items-container: {
          }
        }

        .listContainer {
          padding-top: 24px;
          height: 100%;
          width: 100%;
        }

        .container {
        }

        #commentCount {
          font-size: 14px;
        }

        md-icon-button.openCloseButton {
          width: 56px;
          height: 56px;
          padding-left: 0;
          margin-left: 0;
        }

        .commentText {
          font-size: 14px;
          text-transform: lowercase;
          padding-right: 6px;
        }

        yp-point-comment {
          text-align: left;

        }

        @media (max-width: 520px) {
          lit-virtualizer {
            width: 100%;
          }
        }

        @media (max-width: 450px) {
          lit-virtualizer {
            width: 100%;
          }
        }

        @media (max-width: 360px) {
          lit-virtualizer {
            width: 100%;
          }
        }

        [hidden] {
          display: none !important;
        }
      `,
    ];
  }

  renderComment(comment: YpPointData, index: number) {
    return html` <yp-point-comment
      .point="${comment}"
      tabindex="0"></yp-point-comment>`;
  }

  override render() {
    return html`
      <div class="container layout vertical">
        <div
          class="layout vertical start-justified"
          ?hidden="${this.disableOpenClose}">
          <div
            class="layout horizontal center-center"
            ?hidden="${!this.commentsCount}">
            <div class="commentText">${this.t('point.comments')}</div>
            <div id="commentCount">${this.commentsCount}</div>
          </div>
          <div
            class="layout horizontal center-center"
            ?hidden=${this.commentsCount !== 0}>
            <div class="commentText">${this.t('noComments')}</div>
          </div>
          <div class="layout horizontal">
            <md-icon-button
              aria-label="${this.t('openComments')}"
              title="${this.t('openComments')}"
              aria-controls="${this.open ? this.commentsRegionId : nothing}"
              aria-expanded="${this.open ? "true" : "false"}"
              class="openCloseButton"
              @click="${this.setOpen}"
              ?hidden="${this.open}"><md-icon>keyboard_arrow_right</md-icon></md-icon-button>
            <md-icon-button
              aria-label="${this.t('closeComments')}"
              title="${this.t('closeComments')}"
              aria-controls="${this.open ? this.commentsRegionId : nothing}"
              aria-expanded="${this.open ? "true" : "false"}"
              class="openCloseButton"
              @click="${this.setClosed}"
              ?hidden="${!this.open}"><md-icon>keyboard_arrow_down</md-icon></md-icon-button>
          </div>
        </div>

        ${this.loadFailed ? html`<div role="alert">
          ${this.t('loadCommentsFailed')}
          <md-text-button @click=${this.refresh}>${this.t('retryAction')}</md-text-button>
        </div>` : nothing}
        ${
          this.open && this.comments
            ? html`
              <div
                id="${this.commentsRegionId}"
                class="layout vertical listContainer"
                role="region"
                aria-live="polite"
              >
                <lit-virtualizer
                  ${virtualList(this.comments, this.renderComment)}></lit-virtualizer>

              </div>

              <yp-point-comment-edit
                  @refresh="${this.refresh}"
                  .point="${this.point}"
                  .image="${this.image}"></yp-point-comment-edit>
            `
          : html``
        }
      </div>
    `;
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addListener('yp-point-deleted', this.refresh);
    // Let updated() coalesce a resumed request with any change of thread.
    if (this.resumeLoad) this.requestUpdate();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeListener('yp-point-deleted', this.refresh);
    if (this.loadingList) {
      ++this.requestId;
      this.resumeLoad = true;
      this.loadingList = false;
    }
  }

  setOpen() {
    this.open = true;
    setTimeout(() => {
      this.fire('iron-resize');
    }, 20);
  }

  setClosed() {
    this.open = false;
    setTimeout(() => {
      this.fire('iron-resize');
    }, 20);
  }

  private requestId = 0;

  async refresh() {
    const type = this.commentType;
    const item = this.point ?? this.image;
    const requestId = ++this.requestId;
    this.resumeLoad = !!item && !!type && !this.isConnected;
    if (!item || !type || !this.isConnected) {
      this.loadingList = false;
      return;
    }
    const isCurrent = () => this.isConnected && requestId === this.requestId &&
      item === (this.point ?? this.image) && type === this.commentType;
    this.loadFailed = false;
    this.loadingList = true;
    try {
      // A collapsed thread only needs its count.
      const [count, comments] = await Promise.all([
        window.serverApi.getCommentsCount(type, item.id) as Promise<YpCommentCountsResponse | null>,
        this.open ? window.serverApi.getComments(type, item.id) : undefined,
      ]);
      if (!isCurrent()) return;
      if (count && Number.isFinite(count.count)) {
        this.commentsCount = count.count;
        this.fire('yp-set-comments-count', { count: this.commentsCount });
      } else {
        this.loadFailed = true;
      }
      if (this.open) {
        if (Array.isArray(comments)) this.comments = comments;
        else this.loadFailed = true;
      }
    } catch {
      if (isCurrent()) this.loadFailed = true;
    } finally {
      if (isCurrent()) this.loadingList = false;
    }
  }
}
