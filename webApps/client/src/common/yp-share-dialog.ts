import { html } from "lit";
import { property, customElement } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import { YpBaseElement } from "./yp-base-element.js";
import { ShareMenu, type ShareMenuParams, type ShareMenuShareEvent } from "share-menu/share-menu.js";
import "share-menu/targets/facebook.js";
import "share-menu/targets/email.js";
import "share-menu/targets/whatsapp.js";
import "share-menu/targets/linkedin.js";
import "share-menu/targets/x.js";

// The fallback reflects "opened", and the library responds by starting
// another share(). Keep a single promise so a clipboard denial can be handled.
export class YpShareMenu extends ShareMenu {
  // Match HTMLElement.title when the library has no title attribute.
  override get title() { return super.title ?? ""; }
  override set title(value: string) { super.title = value; }

  override share(params?: ShareMenuParams) {
    return this.opened ? Promise.resolve() : super.share(params);
  }
}

// The dependency narrows addEventListener to its own three events in
// its declarations. At runtime this is a registered HTMLElement subclass.
customElements.define("yp-share-menu", YpShareMenu as typeof YpShareMenu & CustomElementConstructor);

@customElement("yp-share-dialog")
export class YpShareDialog extends YpBaseElement {
  @property({ attribute: false })
  haveSharedContentCallback?: (event: ShareMenuShareEvent) => void;

  @property({ type: String })
  url?: string;

  @property({ type: String })
  image?: string;

  @property({ type: String })
  label?: string;

  private revision = 0;
  private opener?: HTMLElement;

  override render() {
    // The fallback menu captures the text for its clipboard handler when
    // connected. Create it with the current link even on subsequent opens.
    return keyed(this.revision, html`
      <yp-share-menu
        class="shareIcon" id="shareButton" .text=${""}
        .dialogTitle=${this.t("share")}
        .copyHint=${this.t("copyApiKey")}
        .title=${this.label ?? ""}
        .url=${this.url ?? ""}
        .image=${this.image || null}
        @share=${this.shared}
        @close=${this.closed}
        @keydown=${(event: KeyboardEvent) => event.stopPropagation()}
      >
        <share-target-email></share-target-email>
        <share-target-facebook></share-target-facebook>
        <share-target-x></share-target-x>
        <share-target-whatsapp></share-target-whatsapp>
        <share-target-linkedin></share-target-linkedin>
      </yp-share-menu>
    `);
  }

  private shared(event: ShareMenuShareEvent) {
    if (event.currentTarget !== this.$$("#shareButton")) return;
    if (event.detail.target === "clipboard") {
      this.fireGlobal("yp-open-toast", { text: this.t("copiedToClipboard") });
    }
    this.haveSharedContentCallback?.(event);
  }

  private closed(event: Event) {
    if (event.currentTarget !== this.$$("#shareButton")) return;
    this.opener?.focus({ preventScroll: true });
    this.opener = this.haveSharedContentCallback = undefined;
  }

  async open(url: string, label: string, image: string,
    callback: (event: ShareMenuShareEvent) => void) {
    const revision = ++this.revision;
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    this.opener = active instanceof HTMLElement ? active : undefined;
    this.url = url;
    this.label = label;
    this.haveSharedContentCallback = callback;
    this.image = image;
    this.requestUpdate();
    await this.updateComplete;
    if (!this.isConnected || this.revision !== revision) return;
    const menu = this.$$("#shareButton") as ShareMenu;
    // share-menu always creates this decorative thumbnail, including for
    // text-only shares. The neighboring text already names the idea.
    const preview = menu.shadowRoot?.querySelector<HTMLImageElement>("#clipboard-image-preview");
    if (preview) {
      preview.alt = "";
      preview.hidden = !this.image;
      if (this.image) {
        preview.addEventListener("error", () => { preview.hidden = true; }, { once: true });
        if (!preview.hasAttribute("src")) preview.src = this.image;
      }
    }
    void menu.share().catch(() => {
      if (this.isConnected && this.revision === revision) {
        this.fireGlobal("yp-open-toast", { text: this.t("clipboardFailed") });
      }
    });
  }
}
