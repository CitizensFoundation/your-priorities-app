import { html, css, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import { YpBaseElementWithLogin } from "../common/yp-base-element-with-login.js";
import { YpFormattingHelpers } from "../common/YpFormattingHelpers.js";
import type { YpDialogRatings } from "./yp-dialog-ratings.js";
import "./yp-rating.js";

@customElement("yp-post-ratings-info")
export class YpPostRatingsInfo extends YpBaseElementWithLogin {
  @property({ type: Object }) post?: YpPostData;
  @property({ type: Boolean }) votingDisabled = false;
  @property({ type: Boolean }) allDisabled = false;
  @property({ type: Boolean }) cardMode = false;

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener("yp-refresh-post-ratings", this.refreshReplacedControl);
    this.addGlobalListener("yp-post-ratings-updated", (event: CustomEvent<number>) => {
      if (this.post?.id === event.detail) this.requestUpdate();
    });
    // The details view can update the shared post while this card is detached.
    if (this.hasUpdated) this.requestUpdate();
  }

  private get disabled() {
    return this.allDisabled || this.votingDisabled || this.post?.Group?.configuration?.canVote === false;
  }

  static override get styles() {
    return [super.styles, css`
      :host { display: block; min-width: 0; }
      button {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.5rem 1rem;
        padding: 0.5rem 0.875rem;
        min-height: 44px;
        width: 100%;
        border: 1px solid var(--md-sys-color-outline);
        border-radius: 16px;
        color: var(--md-sys-color-on-surface);
        background: var(--md-sys-color-surface-container-low);
        cursor: pointer;
        font: inherit;
        font-size: 0.875rem;
        text-align: start;
        overflow-wrap: anywhere;
      }
      button:focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }
      button:enabled:hover { background-color: var(--md-sys-color-surface-container-high); }
      button:disabled { cursor: default; }
      .summary { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem; }
    `];
  }

  override render() {
    const post = this.post;
    const config = post?.Group?.configuration;
    if (!post || !config?.customRatings?.length) return nothing;
    return html`<button type="button" aria-haspopup="dialog" ?disabled=${this.disabled}
      @click=${(event: Event) => {
        event.stopPropagation();
        this.openRatingsDialog();
      }}>
      <strong>${this.t(this.disabled ? "votingDisabled" : "evaluatePost")}</strong>
      ${config.customRatings.slice(0, 4).map((rating, index) => {
        const result = post.public_data?.ratings?.[index];
        const rated = this.loggedInUser && window.appUser.ratingPostsIndex[post.id]?.[index];
        if (!result?.count || config.hideVoteCount || (config.hideVoteCountUntilVoteCompleted && !rated)) {
          return nothing;
        }
        return html`<span class="summary">
          ${rating.name}
          <yp-rating readOnly .emoji=${rating.emoji} .rate=${result.averageRating}
            .numberOf=${rating.numberOf}></yp-rating>
          (${YpFormattingHelpers.number(result.count)})
        </span>`;
      })}
    </button>`;
  }

  private refreshReplacedControl = (event: CustomEvent<number>) => {
    if (this.post?.id === event.detail) this.refreshRatings();
  };

  private refreshRatings() {
    this.requestUpdate();
    this.fire("refresh", { id: this.post!.id });
  }

  openRatingsDialog(resume?: { postId: number; route: string }) {
    const post = this.post;
    const route = resume?.route ?? location.href;
    const owner = window.appUser.user?.id;
    const sameContext = () => location.href === route && window.appUser.user?.id === owner;
    // Only a login continuation can open the dialog after its control is replaced.
    const current = () => sameContext() && !this.disabled && this.post?.id === post?.id &&
      (resume ? resume.postId === post?.id : this.isConnected);
    if (!post || !current()) return;
    window.appGlobals.activity("open", "post.ratings");
    if (!window.appUser.loggedIn()) {
      window.appUser.loginForRatings(this);
      return;
    }
    window.appDialogs.getRatingsDialogAsync((dialog: YpDialogRatings) => {
      if (!current()) return;
      dialog.open(post, () => {
        if (!sameContext()) return;
        // A layout change can replace an ordinary signed-in card while the dialog is open.
        if (this.isConnected && this.post?.id === post.id) this.refreshRatings();
        else this.fireGlobal("yp-refresh-post-ratings", post.id);
      });
    });
  }
}
