import { LitElement, css, html, nothing } from 'lit';
import { property, customElement } from 'lit/decorators.js';

import { navigateToQuery, type AnalyticsQueryChanges } from './query.js';
import { PlausibleStyles } from './plausibleStyles.js';
import { PlausibleBaseElement } from './pl-base-element.js';
import { BrowserHistory } from './util/history.js';

@customElement('pl-query-button')
export class PlausibleQueryButton extends PlausibleBaseElement {
  @property({ type: Boolean })
  disabled = false;

  @property({ type: Object })
  query!: PlausibleQueryData;

  @property({ type: Object })
  onClick: Function | undefined;

  @property({ type: Object })
  history?: BrowserHistory;

  @property({ type: Object })
  to!: AnalyticsQueryChanges;

  static override get styles() {
    return [
      ...super.styles,
    ];
  }

  override render() {
    return html`
      <button
        class="${this.className}"
        aria-label=${this.getAttribute("aria-label") || ""}
        @click=${(event: CustomEvent) => {
          event.preventDefault();
          navigateToQuery(this.history, this.query, this.to);
          if (this.onClick) this.onClick(event);
        }}
        type="button"
        ?disabled=${this.disabled}
      >
        <slot></slot>
      </button>
    `;
  }
}
