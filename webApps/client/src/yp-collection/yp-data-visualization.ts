import { css, html, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element.js";

@customElement("yp-data-visualization")
export class YpDataVisualization extends YpBaseElement {
  @property({ type: Object }) group!: YpGroupData;

  static override get styles() {
    return [super.styles, css`
      :host {
        display: block;
        max-width: 60rem;
        margin: 0 auto 2rem;
        padding-inline: var(--yp-page-inset, 1rem);
        color: var(--md-sys-color-on-surface);
        font-variant-numeric: tabular-nums;
      }
      .periods, .measures {
        display: grid;
        gap: 1rem;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr));
      }
      .measures { grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem), 1fr)); }
      section {
        padding: 1.25rem 0;
        border-top: 1px solid var(--md-sys-color-outline-variant);
      }
      h2 { margin: 0 0 1rem; font-size: 1.25rem; line-height: 1.4; }
      figure { margin: 0; text-align: center; min-width: 0; }
      .ring {
        position: relative;
        width: min(100%, 9rem);
        aspect-ratio: 1;
        margin: auto;
        display: grid;
        place-items: center;
        font-size: 1.25rem;
        font-weight: 600;
        direction: ltr;
      }
      svg { position: absolute; inset: 0; width: 100%; height: 100%; }
      .track { stroke: var(--md-sys-color-surface-container-highest); }
      figcaption { margin-top: 0.75rem; overflow-wrap: anywhere; line-height: 1.5; }
      strong { display: block; font-size: 1.125rem; }
      @media (forced-colors: active) {
        .track { stroke: GrayText; }
        .amount { stroke: CanvasText; }
      }
    `];
  }

  private measure(label: string, amount: number, percent: number, color: string) {
    const value = Number(percent);
    // A result can exceed its target. Keep the true value in the text.
    const fill = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
    const stroke = CSS.supports("color", color) ? color : "currentColor";
    return html`
      <figure>
        <div class="ring">
          <svg viewBox="0 0 100 100" focusable="false" aria-hidden="true" fill="none" stroke-width="9">
            <circle class="track" cx="50" cy="50" r="44"></circle>
            <circle class="amount" cx="50" cy="50" r="44" pathLength="100" transform="rotate(-90 50 50)"
              stroke=${stroke} stroke-dasharray=${`${fill} 100`}></circle>
          </svg>
          ${Number.isFinite(value) ? `${value}%` : "—"}
        </div>
        <figcaption>${this.t(label)}<strong><bdi>${this.formatAmount(amount)}</bdi></strong></figcaption>
      </figure>
    `;
  }

  formatAmount(amount: number) {
    return Number.isFinite(Number(amount)) && amount != null ? `$${amount}m` : "—";
  }

  override render() {
    const data = this.group?.configuration?.dataForVisualizationJson;
    if (!data) return nothing;
    const overall = data.overallColor || "#367770";
    const year = data.yearColor || "#004f77";
    return html`
      <div class="periods">
        <section>
          <h2>${this.t("overall")}</h2>
          <div class="measures">
            ${this.measure("target", data.overallTargetAmount, data.overallTargetPercent, overall)}
            ${this.measure("actual", data.overallActualAmount, data.overallActualPercent, overall)}
          </div>
        </section>
        <section>
          <h2>${data.currentYear}</h2>
          <div class="measures">
            ${this.measure("target", data.yearTargetAmount, data.yearTargetPercent, year)}
            ${this.measure("actual", data.yearActualAmount, data.yearActualPercent, year)}
          </div>
        </section>
      </div>
    `;
  }
}
