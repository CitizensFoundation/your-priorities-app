import { html, css, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element.js";
import "@material/web/button/text-button.js";
import "@material/web/dialog/dialog.js";
import "../yp-magic-text/yp-magic-text.js";
import "./yp-rating.js";
import type { RatingChoice } from "./yp-rating.js";

@customElement("yp-dialog-ratings")
export class YpDialogRatings extends YpBaseElement {
  @property({ type: Boolean }) isOpen = false;
  @property({ attribute: false }) post?: YpPostData;
  @state() private pending = false;
  @state() private status = "";
  private refresh?: () => void;
  private changed = false;
  private session = 0;

  static override get styles() {
    return [super.styles, css`
      md-dialog { width: min(28rem, 100%); }
      [slot="headline"], [slot="content"] { overflow-wrap: anywhere; }
      .idea { font-size: 1rem; font-weight: 600; margin-block-end: 0.5rem; unicode-bidi: plaintext; }
      p { margin: 0; font-size: 0.9375rem; line-height: 1.5; }
      yp-magic-text { display: block; margin-block: 1rem 0.5rem; font-weight: 600; }
      [role="status"] { min-height: 1.5em; margin-block-start: 1rem; }
      .error { color: var(--md-sys-color-error); }
    `];
  }

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener("yp-logged-in", () => {
      if (this.isOpen) this.close();
    });
  }

  override disconnectedCallback() {
    this.session++;
    super.disconnectedCallback();
  }

  open(post: YpPostData, refresh: () => void) {
    if (!window.appUser.loggedIn() || post.Group?.configuration?.canVote === false) return;
    this.session++;
    this.refresh = refresh;
    this.post = post;
    this.status = "";
    this.pending = this.changed = false;
    this.isOpen = true;
  }

  close() {
    if (!this.isOpen) return;
    this.session++;
    this.isOpen = false;
    if (this.changed) this.refresh?.();
    this.refresh = undefined;
    this.post = undefined;
  }

  override render() {
    const post = this.post;
    return html`<md-dialog
      id="ratingsDialog"
      aria-label=${this.t("evaluatePost")}
      .open=${this.isOpen}
      @cancel=${(event: Event) => { if (this.pending) event.preventDefault(); }}
      @closed=${this.close}
    >
      ${post ? html`
        <div slot="headline">${this.t("evaluatePost")}</div>
        <div slot="content">
          <p class="idea">${post.name}</p>
          <p>${this.t("ratingHelp")}</p>
          ${post.Group.configuration.customRatings?.map((rating, index) => html`
            <yp-magic-text
              .contentId=${post.id} .extraId=${index} textOnly .content=${rating.name}
              .contentLanguage=${post.Group.language} textType="customRatingName"
            ></yp-magic-text>
            <yp-rating
              .postId=${post.id} .ratingIndex=${index}
              .label=${rating.name} .emoji=${rating.emoji}
              .numberOf=${rating.numberOf}
              .rate=${Number(window.appUser.ratingPostsIndex[post.id]?.[index]?.value) || 0}
              .votingDisabled=${this.pending || post.Group.configuration.canVote === false}
              @yp-rating-add=${this.submit}
              @yp-rating-delete=${this.submit}
            ></yp-rating>
          `)}
          <div role="status" class=${this.status === "ratingFailed" ? "error" : ""}>
            ${this.status ? this.t(this.status) : nothing}
          </div>
        </div>
        <div slot="actions">
          <md-text-button class="closeButton" ?disabled=${this.pending}
            @click=${this.close}>${this.t("close")}</md-text-button>
        </div>
      ` : nothing}
    </md-dialog>`;
  }

  private async submit(event: CustomEvent<RatingChoice>) {
    const { postId, ratingIndex, rate } = event.detail;
    const userId = window.appUser.user?.id;
    const session = this.session;
    const config = this.post?.Group?.configuration;
    if (!userId || this.pending || !this.isOpen || this.post?.id !== postId ||
        config?.canVote === false || !config?.customRatings?.[ratingIndex]) return;
    const current = () => this.isConnected && session === this.session &&
      window.appUser.user?.id === userId;
    this.pending = true;
    this.status = "Loading";
    try {
      let confirmed: YpRatingData | undefined;
      if (event.type === "yp-rating-delete") {
        const result = await window.serverApi.deleteRating(postId, ratingIndex);
        if (result !== true) throw new Error("Unconfirmed removal");
      } else {
        const fingerprint = await window.appUser.getBrowserFingerprintData("rating");
        if (!current()) return;
        const result = await window.serverApi.postRating(postId, ratingIndex, {
          value: rate, ...fingerprint,
        });
        const saved = result?.rating;
        if (!saved?.id || Number(saved.post_id) !== postId ||
            Number(saved.type_index) !== ratingIndex || Number(saved.value) !== rate) {
          throw new Error("Unconfirmed rating");
        }
        confirmed = { id: saved.id, post_id: postId, type_index: ratingIndex, value: rate };
      }
      if (!current()) return;
      window.appUser.updateRatingForPost(postId, ratingIndex, confirmed);
      this.changed = true;
      this.status = "saved";
    } catch {
      if (current()) this.status = "ratingFailed";
    } finally {
      if (session === this.session) this.pending = false;
    }
  }
}
