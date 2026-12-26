import { css, html, nothing } from 'lit';
import { property, customElement } from 'lit/decorators.js';

import '../pl-components/pl-dashboard.js';

import './yp-realtime.js';
import './yp-historical.js';

import { PlausibleDashboard } from '../pl-components/pl-dashboard.js';
import { YpServerApi } from '../../common/YpServerApi.js';

@customElement('yp-promotion-dashboard')
export class YpPromotionDashboard extends PlausibleDashboard {
  @property({ type: String })
  plausibleSiteName: string | undefined;

  @property({ type: Object })
  collection!: YpCollectionData;

  @property({ type: String })
  collectionType!: string;

  @property({ type: Number })
  collectionId!: number;

  @property({ type: Number })
  useCommunityId: number | undefined;

  override connectedCallback() {
    super.connectedCallback();
    void this.loadSite(this.connectionSignal!);
  }

  private async loadSite(signal: AbortSignal) {
    try {
      const response = await fetch('/api/users/has/PlausibleSiteName', { signal });
      if (!response.ok) throw new Error("Could not load site name");
      const { plausibleSiteName } = await response.json();
      if (signal.aborted || !plausibleSiteName) return;
      this.plausibleSiteName = plausibleSiteName;
      this.site = {
        domain: plausibleSiteName, hasGoals: true, embedded: false, offset: 1,
        statsBegin: this.collection.created_at!, isDbip: false,
        flags: { custom_dimension_filter: false },
      };
    } catch (error) {
      if (!signal.aborted) this.dispatchEvent(new CustomEvent('yp-error', {
        detail: this.t('featureLoadError'), bubbles: true, composed: true,
      }));
    }
  }

  static override get styles() {
    return [css`
      :host {
        display: block;
        max-width: 1280px;
        width: 100%;
      }
    `];
  }

  override render() {
    if (this.site && this.query) {
      if (this.query!.period === 'realtime') {
        return html`
          <yp-realtime
            .timer="${this.timer}"
            .site="${this.site}"
            .currentRole="${this.currentUserRole}"
            .query="${this.query}"
            .collectionType="${this.collectionType}"
            .collectionId="${this.collectionId}"
            .history="${this.history}"
            .proxyUrl="${`/api/${YpServerApi.transformCollectionTypeToApi(this.collectionType)}/${this.collectionId}/plausibleStatsProxy${this.useCommunityId ? `?communityId=${this.useCommunityId}` : ''}`}"
            proxyFaviconBaseUrl="/api/users/PlausibleFavIcon/"
          ></yp-realtime>
        `;
      } else {
        return html`
          <yp-historical
            .timer="${this.timer}"
            .site="${this.site}"
            .history="${this.history}"
            .currentRole="${this.currentUserRole}"
            .query="${this.query}"
            .collectionType="${this.collectionType}"
            .collectionId="${this.collectionId}"
            .proxyUrl="${`/api/${YpServerApi.transformCollectionTypeToApi(this.collectionType)}/${this.collectionId}/plausibleStatsProxy${this.useCommunityId ? `?communityId=${this.useCommunityId}` : ''}`}"
            proxyFaviconBaseUrl="/api/users/PlausibleFavIcon/"
          ></yp-historical>
        `;
      }
    } else {
      return nothing;
    }
  }
}
