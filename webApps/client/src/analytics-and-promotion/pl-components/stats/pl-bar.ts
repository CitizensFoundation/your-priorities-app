import { LitElement, css, html, nothing } from 'lit';
import { property, customElement } from 'lit/decorators.js';
import { PlausibleBaseElement } from '../pl-base-element';

export function barWidth(count: number, all: readonly object[] = [], plot = 'visitors') {
  let max = 0;
  for (const row of all) {
    const value = (row as Record<string, unknown>)[plot];
    if (typeof value === 'number' && Number.isFinite(value)) max = Math.max(max, value);
  }
  if (!max || !Number.isFinite(count) || count <= 0) return 0;
  return Math.min(100, count / max * 100);
}

@customElement('pl-bar')
export class PlausibleBar extends PlausibleBaseElement {
  @property({ type: Number })
  count!: number;

  @property({ type: Array })
  all?: readonly object[];

  @property({ type: String })
  maxWidthDeduction!: string;

  @property({ type: String })
  plot = 'visitors';

  @property({ type: String })
  bg: string | undefined;

  static override get styles() {
    return [
      ...super.styles,
      css`
        :host {
          width: 90%;
        }

        .faviconMargin {
          margin-left: 30px;
        }

        .rounded {
          border-radius: 12px;
        }
      `,

      css``,
    ];
  }

  override render() {
    const width = barWidth(this.count, this.all, this.plot);
    return html`
      <div
        class="w-full relative"
        style="max-width: calc(100% - ${this.maxWidthDeduction || '0px'});"
      >
        <div
          class="${`absolute top-0 left-0 h-full test rounded ${
            this.bg || ''
          }`}"
          style="width: ${width}%;"
        ></div>
        <slot></slot>
      </div>
    `;
  }
}
