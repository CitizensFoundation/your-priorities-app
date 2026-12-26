import { html, css } from "lit";
import { customElement, property } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element.js";

export interface RatingChoice {
  postId: number;
  ratingIndex: number;
  rate: number;
}

// The parent owns the confirmed value. Selecting it again requests removal.
@customElement("yp-rating")
export class YpRating extends YpBaseElement {
  @property() emoji = "⭐";
  @property() label = "";
  @property({ type: Boolean }) votingDisabled = false;
  @property({ type: Boolean }) readOnly = false;
  @property({ type: Number }) postId?: number;
  @property({ type: Number }) ratingIndex?: number;
  @property({ type: Number }) numberOf = 5;
  @property({ type: Number }) rate = 0;

  static override get styles() {
    return [super.styles, css`
      :host { display: block; max-width: 100%; }
      .choices { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
      button {
        font: inherit;
        display: grid;
        gap: 2px;
        place-items: center;
        min-width: 44px;
        min-height: 48px;
        border-radius: 12px;
        padding: 6px;
        background: var(--md-sys-color-surface);
        color: var(--md-sys-color-on-surface);
        border: 1px solid var(--md-sys-color-outline);
        cursor: pointer;
      }
      button[aria-pressed="true"] {
        background: var(--md-sys-color-primary-container);
        color: var(--md-sys-color-on-primary-container);
        border-color: currentColor;
        box-shadow: inset 0 0 0 1px currentColor;
      }
      button span { font-size: 1.25rem; line-height: 1.3; }
      button:disabled { cursor: default; }
      button:focus-visible, button:enabled:hover { outline: 2px solid currentColor; }
      button:focus-visible { outline-offset: 2px; }
    `];
  }

  override render() {
    const count = Math.min(5, Math.max(1, Math.floor(Number(this.numberOf)) || 5));
    if (this.readOnly) {
      return html`<span aria-hidden="true">${this.emoji}</span>
        ${this.rate ? Number(Number(this.rate).toFixed(1)) : "–"} / ${count}`;
    }
    const label = this.label || this.t("evaluate");
    const symbol = this.emoji || "⭐";
    return html`<div class="choices" role="group" aria-label=${label}>
      ${Array.from({ length: count }, (_, index) => {
        const value = index + 1;
        return html`<button
          type="button"
          aria-label=${`${label} ${value} / ${count}`}
          aria-pressed=${this.rate === value}
          ?disabled=${this.votingDisabled}
          @click=${() => this.choose(value)}
        ><span aria-hidden="true">${symbol === "⭐" && value > this.rate ? "☆" : symbol}</span>${value}</button>`;
      })}
    </div>`;
  }

  private choose(rate: number) {
    if (this.readOnly || this.votingDisabled || this.postId == null || this.ratingIndex == null) return;
    const detail: RatingChoice = { postId: this.postId, ratingIndex: this.ratingIndex, rate };
    this.fire(this.rate === rate ? "yp-rating-delete" : "yp-rating-add", detail);
  }
}

// Preserve the original SDK tag for existing embeds.
@customElement("yp-ratings")
export class YpRatings extends YpRating {}
