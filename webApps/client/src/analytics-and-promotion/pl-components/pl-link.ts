import { css, html } from 'lit';
import { property, customElement } from 'lit/decorators.js';
import { ifDefined } from 'lit/directives/if-defined.js';
import { PlausibleBaseElement } from './pl-base-element.js';

type AnalyticsTarget = string | { pathname?: string; search?: string };

export function analyticsHref(target?: AnalyticsTarget) {
  if (!target) return undefined;
  try {
    const address = typeof target === 'string' ? target : (target.pathname || location.pathname);
    const url = new URL(address, location.href);
    if (url.origin !== location.origin || !['http:', 'https:'].includes(url.protocol)) return undefined;
    if (typeof target !== 'string') url.search = target.search ?? '';
    return url.href;
  } catch {
    return undefined;
  }
}

@customElement('pl-link')
export class PlausibleLink extends PlausibleBaseElement {
  @property({ attribute: false })
  to?: AnalyticsTarget;

  static override get styles() {
    return [...super.styles, css`:host { padding-block: 0.4rem; }`];
  }

  get currentUri() {
    return analyticsHref(this.to);
  }

  onClick(e: MouseEvent) {
    const target = this.currentUri;
    if (!target || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (target === location.href) return;
    window.history.pushState({}, '', target);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }

  override render() {
    return html`<a href=${ifDefined(this.currentUri)} @click=${this.onClick}><slot></slot></a>`;
  }
}
