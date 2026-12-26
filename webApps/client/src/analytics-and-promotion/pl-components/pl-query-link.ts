import { html } from 'lit';
import { property, customElement } from 'lit/decorators.js';
import { generateQueryString, navigateToQuery, type AnalyticsQueryChanges } from './query.js';
import { PlausibleBaseElement } from './pl-base-element.js';
import type { BrowserHistory } from './util/history.js';

@customElement('pl-query-link')
export class PlausibleQueryLink extends PlausibleBaseElement {
  @property({ attribute: false }) onClick?: (event: MouseEvent) => void;
  @property({ type: Object }) query!: PlausibleQueryData;
  @property({ type: Object }) to!: AnalyticsQueryChanges;
  @property({ type: Object }) history?: BrowserHistory;

  private navigate(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigateToQuery(this.history, this.query, this.to);
    this.onClick?.(event);
  }

  override render() {
    return html`<a href=${location.pathname + '?' + generateQueryString(this.to)}
      @click=${this.navigate}><slot></slot></a>`;
  }
}
