import "@material/web/button/text-button.js";
import { css, html } from "lit";
import { property, query, customElement } from "lit/decorators.js";

import { YpBaseElement } from "./yp-base-element.js";
import { ifDefined } from "lit/directives/if-defined.js";
declare const __EMOJI_SOURCE__: string;
import "emoji-picker-element";

import "@material/web/dialog/dialog.js";
import { MdDialog } from "@material/web/dialog/dialog.js";

@customElement("yp-emoji-dialog")
export class YpEmojiDialog extends YpBaseElement {
  @property({ type: Object })
  inputTarget: HTMLInputElement | undefined;

  trigger: HTMLElement | undefined;

  override connectedCallback() {
    super.connectedCallback();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
  }

  static override get styles() {
    return [
      css`
        emoji-picker {
          --background: var(--md-sys-color-surface);
          --border-color: var(--md-sys-color-outline-variant);
          --emoji-padding: clamp(0.125rem, 1.5vw, 0.5rem);
          width: min(78vw, 22rem);
          max-height: 60dvh;
        }
        @media (max-width: 360px) {
          emoji-picker { --num-columns: 6; --category-emoji-size: 1rem; }
        }
      `,
    ];
  }

  closeDialog() {
    (this.$$("#emojiDialog") as MdDialog).open = false;
    this.fire("dialog-closed");
  }

  open(trigger: HTMLElement, inputTarget: HTMLInputElement) {
    this.trigger = trigger;
    this.inputTarget = inputTarget;
    if (this.inputTarget) {
      (this.$$("#emojiDialog") as MdDialog).open = true;
    } else {
      console.error("No input target for emoji dialog");
    }
  }

  emojiClick(e: CustomEvent) {
    const emoji = e.detail.emoji;
    const emojiText = emoji.unicode;
    if (this.inputTarget) {
      const start = this.inputTarget.selectionStart ?? this.inputTarget.value.length;
      const end = this.inputTarget.selectionEnd ?? start;
      const text = this.inputTarget.value;
      this.inputTarget.value =
        text.substring(0, start || 0) + emojiText + text.substring(end || 0);
      this.inputTarget.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      this.inputTarget.focus();
      this.inputTarget.setSelectionRange(
        start + emojiText.length,
        start + emojiText.length
      );
    }
    this.closeDialog();
  }

  protected override render(): unknown {
    return html`
      <md-dialog id="emojiDialog" @closed="${this.closeDialog}">
        <div slot="content">
          <emoji-picker
            id="emojiPicker"
            data-source=${ifDefined(typeof __EMOJI_SOURCE__ === "string" ? __EMOJI_SOURCE__ : undefined)}
            @emoji-click="${this.emojiClick}"
          ></emoji-picker>
        </div>
        <div slot="actions">
          <md-text-button @click="${this.closeDialog}"
            >${this.t("close")}</md-text-button
          >
        </div>
      </md-dialog>
    `;
  }
}
