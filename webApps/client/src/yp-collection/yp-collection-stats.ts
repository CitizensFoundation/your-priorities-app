import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import { YpBaseElement } from "../common/yp-base-element.js";
import { YpFormattingHelpers } from "../common/YpFormattingHelpers.js";

import "@material/web/icon/icon.js";

@customElement("yp-collection-stats")
export class YpCollectionStats extends YpBaseElement {
  @property({ type: Object })
  collection: YpCollectionData | undefined;

  @property({ type: String })
  collectionType: string | undefined;

  static override get styles() {
    return [
      super.styles,
      css`
        :host { display: block; min-width: 0; max-width: 100%; }
        .stats {
          display: flex;
          flex-wrap: wrap;
          justify-content: var(--yp-stats-align, flex-end);
          gap: 0.375rem 1rem;
          color: var(--md-sys-color-on-surface-variant);
          font-size: 1.0625rem;
          line-height: 1.5;
          font-variant-numeric: tabular-nums;
        }
        .stat {
          display: inline-flex;
          align-items: center;
          gap: 0.375rem;
          max-width: 100%;
        }
        .stats-text { overflow-wrap: anywhere; }
        .label {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }
      `,
    ];
  }

  private stat(icon: string, key: string, value?: number) {
    const label = this.t(key);
    return html`
      <span class="stat" title=${label}>
        <md-icon aria-hidden="true">${icon}</md-icon>
        <span class="stats-text"><span class="label">${label} </span>${YpFormattingHelpers.number(value ?? 0)}</span>
      </span>
    `;
  }

  override render() {
    if (!this.collection) return nothing;
    const { counter_posts, counter_points, counter_users } = this.collection;
    return html`
      <div class="stats">
        ${this.collectionType === "group" ? nothing : this.stat("lightbulb_outline", "stats.posts", counter_posts)}
        ${this.collectionType === "community" ? nothing : this.stat("comment", "statsPoints", counter_points)}
        ${this.stat("person", "stats.users", counter_users)}
      </div>
    `;
  }
}
