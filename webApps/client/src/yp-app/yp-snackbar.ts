import { html, css, type PropertyValues } from "lit";
import { customElement, property } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element.js";

@customElement("yp-snackbar")
export class YpSnackbar extends YpBaseElement {
  @property({ type: Boolean, reflect: true })
  open = false;

  @property({ type: String })
  labelText = "";

  @property({ type: Number })
  timeoutMs = 5000; // Default duration for the snackbar

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          --snackbar-background-color: var(
            --md-sys-color-inverse-surface,
            #323232
          );
          --snackbar-text-color: var(--md-sys-color-on-inverse-surface, white);
          --snackbar-action-color: var(--md-sys-color-inverse-primary, #bb86fc);
          --snackbar-elevation: var(--md-sys-elevation-level3, 6px);
          --snackbar-border-radius: var(--md-sys-shape-corner-extra-small, 4px);
          --snackbar-padding: 16px;
          --snackbar-margin: 8px;
        }

        .snackbar {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          justify-content: flex-end;
          gap: 0.5rem;
          box-sizing: border-box;
          width: max-content;
          max-width: min(35.5rem, calc(100vw - 2 * var(--snackbar-margin)));
          max-height: calc(100dvh - 2rem);
          overflow: auto;
          overflow-wrap: anywhere;
          padding: var(--snackbar-padding);
          background-color: var(--snackbar-background-color);
          color: var(--snackbar-text-color);
          box-shadow: var(--snackbar-elevation);
          border-radius: var(--snackbar-border-radius);
          position: fixed;
          bottom: calc(var(--snackbar-margin) + env(safe-area-inset-bottom));
          left: 50%;
          z-index: 1000;
          transform: translate(-50%, calc(100% + 1rem));
          visibility: hidden;
        }
        @media (prefers-reduced-motion: no-preference) {
          .snackbar { transition: transform 180ms ease-out; }
        }
        :host([open]) .snackbar {
          transform: translateX(-50%);
          visibility: visible;
        }
        .message { flex: 1 1 14rem; min-width: 0; line-height: 1.5; }
        ::slotted(*) {
          --md-text-button-label-text-color: var(--snackbar-text-color);
          --md-text-button-hover-label-text-color: var(--snackbar-text-color);
          --md-text-button-focus-label-text-color: var(--snackbar-text-color);
          --md-icon-button-icon-color: var(--snackbar-text-color);
          --md-icon-button-hover-icon-color: var(--snackbar-text-color);
          max-width: 100%;
        }
      `,
    ];
  }

  private timer?: number;

  showSnackbar() {
    window.clearTimeout(this.timer);
    if (this.isConnected && this.open && this.timeoutMs > 0) {
      this.timer = window.setTimeout(() => this.closeSnackbar(), this.timeoutMs);
    }
  }

  override connectedCallback() {
    super.connectedCallback();
    if (this.open) this.showSnackbar();
  }

  override disconnectedCallback() {
    window.clearTimeout(this.timer);
    super.disconnectedCallback();
  }

  override updated(changes: PropertyValues<this>) {
    super.updated(changes);
    if (changes.has("open") || changes.has("labelText") || changes.has("timeoutMs")) {
      this.showSnackbar();
    }
  }

  closeSnackbar() {
    if (!this.open) return;
    window.clearTimeout(this.timer);
    this.open = false;
    this.dispatchEvent(new CustomEvent("closed"));
  }

  protected renderMessage() {
    return html`<span class="message">${this.labelText}</span>`;
  }

  override render() {
    return html`
      <div class="snackbar" role="status" aria-atomic="true" ?inert=${!this.open} aria-hidden=${!this.open}>
        ${this.renderMessage()}
        <slot name="dismiss" @click="${this.closeSnackbar}"></slot>
        <slot name="action"></slot>
      </div>
    `;
  }
}
