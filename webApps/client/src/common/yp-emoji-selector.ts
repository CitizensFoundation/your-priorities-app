import { html, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";
import { YpBaseElement } from "./yp-base-element.js";
//import insertTextAtCursor from 'insert-text-at-cursor';

import "@material/web/iconbutton/icon-button.js";
import type { YpEmojiDialog } from "./yp-emoji-dialog.js";
import { loadElement } from "./LazyViews.js";

@customElement("yp-emoji-selector")
export class YpEmojiSelector extends YpBaseElement {
  private static idCounter = 0;

  @property({ type: Object })
  inputTarget: HTMLInputElement | undefined;

  @property({ type: Boolean })
  open: boolean = false;

  @property({ type: Boolean }) loadError = false;

  private dialogId = `emojiPickerDialog-${YpEmojiSelector.idCounter++}`;

  override render() {
    return html`
      <md-icon-button
        id="trigger"
        aria-label="${this.t("addEmoji")}"
        title="${this.t("addEmoji")}"
        aria-haspopup="dialog"
        aria-controls="${this.open ? this.dialogId : nothing}"
        aria-expanded="${this.open ? "true" : "false"}"
        @click="${this.togglePicker}"
        ><md-icon>sentiment_satisfied_alt</md-icon></md-icon-button
      >
      ${this.loadError ? html`<span role="alert">${this.t("featureLoadError")}</span>` : nothing}
      ${this.open
        ? html`<yp-emoji-dialog
            id="${this.dialogId}"
            @dialog-closed="${() => (this.open = false)}"
            .inputTarget="${this.inputTarget}"
          ></yp-emoji-dialog>`
        : html``}
    `;
  }

  async togglePicker() {
    const trigger = this.$$("#trigger") as HTMLElement;
    this.loadError = false;
    try {
      await loadElement("yp-emoji-dialog", () => import("./yp-emoji-dialog.js"));
    } catch {
      this.loadError = true;
      return;
    }
    if (!this.isConnected) return;
    this.open = true;
    await this.updateComplete;
    const emojiDialog = this.$$("yp-emoji-dialog") as YpEmojiDialog;
    await emojiDialog.updateComplete;
    if (emojiDialog.isConnected) emojiDialog.open(trigger, this.inputTarget!);
  }
}
