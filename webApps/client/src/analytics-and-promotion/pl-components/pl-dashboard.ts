//import { withRouter } from 'react-router-dom';
import { LitElement, css, html, nothing } from 'lit';
import { property, customElement } from 'lit/decorators.js';

import './pl-realtime.js';
import './pl-historical.js';

import { parseQuery } from './query';
import * as api from './api';

//import { withComparisonProvider } from './comparison-provider-hoc';

import { BrowserHistory, createBrowserHistory } from './util/history.js';
import { PlausibleBaseElementWithState } from './pl-base-element-with-state.js';

import { AnalyticsTimer } from './analytics-timer.js';

// The browser-history adapter installs its popstate listener when constructed.
let analyticsHistory: BrowserHistory | undefined;

@customElement('pl-dashboard')
export class PlausibleDashboard extends PlausibleBaseElementWithState {
  @property({ type: Object })
  history!: BrowserHistory;

  @property({ type: String })
  metric = 'visitors'

  /*private routes = new Routes(this, [
    { path: '/', render: () => html`<h1>Home</h1>` },
    { path: '/communities', render: () => html`<h1>Communities</h1>` },
    { path: '/about', render: () => html`<h1>About</h1>` },
  ]);*/

  resetState() {}

  override connectedCallback() {
    super.connectedCallback();
    this.timer ??= new AnalyticsTimer();
    this.history = analyticsHistory ??= createBrowserHistory();
    if (this.hasUpdated && this.site) this.query = parseQuery(location.search, this.site);
    window.addEventListener('popstate', () => {
      if (this.site) this.query = parseQuery(location.search, this.site);
    }, { signal: this.connectionSignal });
  }

  override disconnectedCallback() {
    this.timer?.stop();
    super.disconnectedCallback();
  }

  static override get styles() {
    return [
      ...super.styles,
    ];
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>): void {
    super.updated(changedProperties);
    if (changedProperties.has('site') && this.site) this.query = parseQuery(location.search, this.site);
    if (changedProperties.has('query')) {
      api.cancelAll();
      this.resetState();
    }
  }

  override render() {
    if (this.site && this.query) {
      if (this.query!.period === 'realtime') {
        return html`
          <pl-realtime
            .timer="${this.timer}"
            .site="${this.site}"
            .currentRole="${this.currentUserRole}"
            .query="${this.query}"
            .history="${this.history}"
            .proxyUrl="${this.proxyUrl}"
            .proxyFaviconBaseUrl="${this.proxyFaviconBaseUrl}"
          ></pl-realtime>
        `;
      } else {
        return html`
          <pl-historical
            .timer="${this.timer}"
            .site="${this.site}"
            .history="${this.history}"
            .currentRole="${this.currentUserRole}"
            .query="${this.query}"
            .proxyUrl="${this.proxyUrl}"
            .proxyFaviconBaseUrl="${this.proxyFaviconBaseUrl}"
          ></pl-historical>
        `;
      }
    } else {
      return nothing;
    }
  }
}
