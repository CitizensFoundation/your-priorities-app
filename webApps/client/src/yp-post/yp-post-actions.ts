import { html, css, PropertyValues } from "lit";
import {
  type VoteCopies, type PendingVoteChange, applyVoteTotals, captureVoteBaseline, claimVote, confirmVote,
  groupVoteLimit, isConfirmedVote, voteBlockedByLimit, votePending,
} from "./endorsement.js";
import { customElement, property, state } from "lit/decorators.js";
import { checkVote, type OnlineGroupVote, withOnlineGroupVote } from "../yp-app/YpOffline.js";
import { YpFormattingHelpers } from "../common/YpFormattingHelpers.js";
import { YpBaseElement } from "../common/yp-base-element.js";

import "@material/web/iconbutton/filled-icon-button.js";
import "@material/web/iconbutton/filled-tonal-icon-button.js";
import "@material/web/labs/badge/badge.js";

import { ifDefined } from "lit/directives/if-defined.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";

@customElement("yp-post-actions")
export class YpPostActions extends YpBaseElement {
  @property({ type: Object })
  post!: YpPostData;

  @property({ type: String })
  endorsementButtons = "hearts";

  @property({ type: Boolean })
  headerMode = false;

  @property({ type: Boolean })
  forceSmall = false;

  @property({ type: Number })
  endorseValue = 0;

  @property({ type: Boolean })
  allDisabled = false;

  @property({ type: String })
  disabledTitle: string | undefined;

  @property({ type: Boolean })
  floating = false;

  @property({ type: Boolean })
  votingDisabled = false;

  @property({ type: Boolean })
  smallerIcons = false;

  @property({ type: Number })
  maxNumberOfGroupVotes: number | undefined;

  @property({ type: Number })
  numberOfGroupVotes: number | undefined;

  @property({ type: Boolean })
  forceShowDebate = false;

  @property({ type: Boolean })
  onlyShowDebate = false;

  @property({ type: Boolean })
  forceHideDebate = false;

  @property({ type: Boolean })
  hideVoteCount = false;

  @property({ type: Boolean })
  compact = false;

  @state() private voteMessage?: string;

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener("yp-got-endorsements-and-qualities", this.syncVote);
    this.addGlobalListener("yp-collect-vote-posts", this.collectVotePost);
    this.addGlobalListener("yp-vote-confirmed", this.voteConfirmed);
    this.addGlobalListener("yp-resume-endorsement", this.resumeEndorsement);
    this.addGlobalListener("yp-vote-pending-changed", this.votePendingChanged);
    this.addGlobalListener("yp-debate-info", this.debateUpdated);
    this.addGlobalListener("yp-pending-changed", this.pendingChanged);
    this.addGlobalListener("yp-logged-in", this.onSessionChange);
    this.syncVote();
    if (this.hasUpdated) this.requestUpdate();
    this.setStaticThemeFromConfig();
  }

  override disconnectedCallback() {
    this.removeGlobalListener("yp-got-endorsements-and-qualities", this.syncVote);
    this.removeGlobalListener("yp-collect-vote-posts", this.collectVotePost);
    this.removeGlobalListener("yp-vote-confirmed", this.voteConfirmed);
    this.removeGlobalListener("yp-resume-endorsement", this.resumeEndorsement);
    this.removeGlobalListener("yp-vote-pending-changed", this.votePendingChanged);
    this.removeGlobalListener("yp-debate-info", this.debateUpdated);
    this.removeGlobalListener("yp-pending-changed", this.pendingChanged);
    this.removeGlobalListener("yp-logged-in", this.onSessionChange);
    super.disconnectedCallback();
  }

  private onSessionChange = () => {
    this.voteMessage = undefined;
    this.syncVote();
    this.requestUpdate();
  };

  private get pending() {
    const userId = window.appUser?.user?.id;
    return !!userId && !!this.post && votePending(userId, this.post.id,
      this.maxNumberOfGroupVotes !== 0 ? this.post.group_id : undefined);
  }

  private votePendingChanged = ({ detail }: CustomEvent<PendingVoteChange>) => {
    if (window.appUser.user?.id !== detail.userId || !this.post) return;
    if (detail.postId === this.post.id || detail.groupId === this.post.group_id) this.requestUpdate();
  };

  private pendingChanged = () => {
    if (this.voteMessage === "pendingSaved" && !window.appGlobals.offline?.pendingVote(this.post?.id)) {
      this.voteMessage = undefined;
    }
  };

  private debateUpdated = (event: CustomEvent<{ postId: number; count: number }>) => {
    if (!this.post || this.post.id !== event.detail.postId) return;
    this.post.counter_points = event.detail.count;
    this.requestUpdate();
  };

  private collectVotePost = ({ detail }: CustomEvent<VoteCopies>) => {
    if (this.post?.id === detail.postId) detail.copies.add(this.post);
  };

  private voteConfirmed = (event: CustomEvent<{ postId: number }>) => {
    if (!this.post || event.detail.postId !== this.post.id) return;
    this.voteMessage = undefined;
    this.syncVote();
    this.requestUpdate();
  };

  private syncVote = () => {
    if (!this.post) return;
    const user = window.appUser;
    const loggedIn = user?.loggedIn();
    this.setVote(loggedIn ? user.endorsementPostsIndex[this.post.id]?.value ?? 0 : 0);
    this.numberOfGroupVotes = loggedIn
      ? user.groupCurrentVoteCountIndex[this.post.group_id] : undefined;
  };

  private setVote(value: number) {
    this.endorseValue = value;
    const config = this.post.Group?.configuration;
    this.hideVoteCount = !!config?.hideVoteCount ||
      (!!config?.hideVoteCountUntilVoteCompleted && !value);
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed);
    if (changed.has("post") && this.post) {
      const config = this.post.Group?.configuration;
      this.voteMessage = undefined;
      this.endorsementButtons = config?.endorsementButtons ?? "hearts";
      this.smallerIcons = !["hearts", "hats"].includes(this.endorsementButtons);
      this.maxNumberOfGroupVotes = groupVoteLimit(config?.maxNumberOfGroupVotes);
      this.syncVote();
    }
  }

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
        }

        .action-bar {
          position: relative;
        }

        .action-bar[compact] {
          position: relative;
          align-items: center;
          justify-content: flex-start;
        }

        .action-bar-small {
          margin-top: 8px;
          position: absolute;
          width: 100%;
          bottom: -32px;
          vertical-align: bottom !important;
        }

        .action-text {
          font-size: 23px;
          text-align: start;
          font-variant-numeric: tabular-nums;
          vertical-align: bottom;
          padding-top: 6px;
          margin-top: 6px;
          margin-inline-start: 12px;
        }

        .action-bar[compact] .action-text {
          font-size: 20px;
          line-height: 36px;
          margin: 0;
          margin-inline-start: 6px;
          padding: 0;
        }

        .action-icon[hide-vote-count] {
          margin-inline-end: 16px;
        }

        .voteStatus {
          max-width: min(23rem, calc(100vw - 48px));
          font-size: 0.875rem;
          line-height: 1.45;
          color: var(--md-sys-color-error);
          overflow-wrap: anywhere;
        }

        .voteStatus[saved] {
          color: var(--md-sys-color-on-surface);
        }

        .action-debate {
          margin-inline: 8px 16px;
        }

        .top-debate[force-show-debate] {
          margin-inline-start: 16px;
        }

        md-filled-icon-button[is-static-theme] {
          --md-sys-color-primary: var(--md-sys-color-primary-container);
          --md-sys-color-on-primary: var(--md-sys-color-on-primary-container);
          --md-filled-icon-button-toggle-icon-color: var(
            --md-sys-color-on-primary-container
          );
          --md-filled-icon-button-toggle-focus-icon-color: var(
            --md-sys-color-on-primary-container
          );
          --md-filled-icon-button-toggle-pressed-icon-color: var(
            --md-sys-color-on-primary-container
          );
          --md-filled-icon-button-toggle-hover-icon-color: var(
            --md-sys-color-on-primary-container
          );
        }

        md-badge {
          --md-badge-color: var(--md-sys-color-secondary);
          --md-badge-large-color: var(--md-sys-color-secondary);
          margin-bottom: -18px;
        }

        .action-up, .action-down { align-items: center; }

        .down-text, .up-text {
          padding: 0;
          margin-block: 0;
          line-height: 40px;
        }

        .up-text { margin-inline-end: clamp(16px, 6vw, 32px); }
        .action-bar[compact] .up-text { margin-inline-end: 12px; }
        .action-bar { flex-wrap: wrap; row-gap: 0.5rem; }

        /* Unselected icons sit on the neutral surface, including in dark mode. */
        md-filled-icon-button.mainIcons:not([selected]) {
          --md-filled-icon-button-toggle-icon-color: var(--md-sys-color-on-surface);
          --md-filled-icon-button-toggle-hover-icon-color: var(--md-sys-color-on-surface);
          --md-filled-icon-button-toggle-focus-icon-color: var(--md-sys-color-on-surface);
          --md-filled-icon-button-toggle-pressed-icon-color: var(--md-sys-color-on-surface);
        }

        .action-bar[compact] md-filled-icon-button.mainIcons {
          --md-filled-icon-button-container-width: 36px;
          --md-filled-icon-button-container-height: 36px;
          --md-filled-icon-button-icon-size: 20px;
        }

        md-filled-tonal-icon-button.debateIcon {
          margin-top: 2px;
        }

        .up-vote-icon {
          margin-inline-start: 4px;
        }

        .shareButtonContainer {
          position: absolute;
          bottom: 55px;
          right: -32px;
          padding: 0;
          margin: 0;
          margin-bottom: 8px;
        }

        .shareButton {
          padding: 2px;
        }

        .shareShare {
          padding: 0;
          margin: 0;
        }

        @media screen and (-ms-high-contrast: active),
          (-ms-high-contrast: none) {
          .action-debate {
            display: none;
          }
        }

        [hidden] {
          display: none !important;
        }

        div[rtl] {
          direction: rtl;
        }

        md-filled-icon-button.thumbs-with-color-up {
          --md-sys-color-primary: var(--yp-sys-color-up);
          --md-sys-color-on-primary: var(--yp-sys-color-up-on);
        }

        md-filled-icon-button.thumbs-with-color-down {
          --md-sys-color-primary: var(--yp-sys-color-down);
          --md-sys-color-on-primary: var(--yp-sys-color-down-on);
        }
      `,
    ];
  }

  renderDebate() {
    return html`<div
      style="position: relative"
      class="top-debate"
      ?force-show-debate="${this.forceShowDebate}"
    >
      <div
        class="action-debate layout horizontal"
        ?hidden="${this.hideDebate || this.forceHideDebate}"
      >
        <md-filled-tonal-icon-button
          aria-label="${this.t("debate")} (${YpFormattingHelpers.number(this.post.counter_points)})"
          @click=${this._goToPostIfNotHeader}
        >
          <md-icon>chat_bubble_outline</md-icon>
        </md-filled-tonal-icon-button>
        <md-badge
          ?hidden="${this.post.counter_points == 0 && !this.forceShowDebate}"
          .value="${YpFormattingHelpers.number(this.post.counter_points)}"
        ></md-badge>
      </div>
    </div>`;
  }

  override render() {
    if (this.onlyShowDebate) {
      return this.renderDebate();
    } else {
      const formattedUpVotes = YpFormattingHelpers.number(
        this.post.counter_endorsements_up
      );
      const formattedDownVotes = YpFormattingHelpers.number(
        this.post.counter_endorsements_down
      );
      const upVoteCountLabel = `${this.customVoteUpHoverText}: ${formattedUpVotes}`;
      const downVoteCountLabel = `${this.customVoteDownHoverText}: ${formattedDownVotes}`;

      return html`
        <div
          ?rtl="${this.rtl}"
          aria-busy=${this.pending}
          title="${ifDefined(this.post.Group?.configuration?.canVote === false
            ? this.t("votingDisabled") : this.disabledTitle)}"
          ?floating=${this.floating}
          ?compact="${this.compact}"
          class="action-bar layout horizontal center-center"
        >
          <div
            id="actionUp"
            ?only-up-vote-showing="${this.onlyUpVoteShowing}"
            class="action-up layout horizontal layout start justified"
          >
            <md-filled-icon-button
              ?is-static-theme="${this.hasStaticTheme}"
              toggle
              ?hide-vote-count="${this.hideVoteCount}"
              ?selected="${this.isEndorsed}"
              ?smaller-icons="${this.smallerIcons}"
              ?disabled="${this.votingStateDisabled}"
              .title="${this.customVoteUpHoverText}"
              aria-label="${this.hideVoteCount ? this.customVoteUpHoverText : upVoteCountLabel}"
              class="action-icon up-vote-icon mainIcons ${this
                .endorsementButtons == "thumbsWithColor"
                ? "thumbs-with-color-up"
                : ""}"
              @click="${this.upVote}"
              ><md-icon slot="selected"
                >${this.endorseModeIcon(this.endorsementButtons, "up")}</md-icon
              ><md-icon id="actionUpIcon"
                >${this.endorseModeIcon(this.endorsementButtons, "up")}</md-icon
              ></md-filled-icon-button
            >
            <div
              ?rtl="${this.rtl}"
              class="action-text up-text"
              ?hidden="${this.hideVoteCount}"
              aria-hidden="true"
            >
              <span aria-hidden="true">${formattedUpVotes}</span>
            </div>
          </div>

          <div
            id="actionDown"
            class="action-down layout horizontal layout start justified"
            ?hidden="${this.hideDownVote}"
          >
            <md-filled-icon-button
              toggle
              ?is-static-theme="${this.hasStaticTheme}"
              ?selected="${this.isOpposed}"
              ?smaller-icons="${this.smallerIcons}"
              ?disabled="${this.voteDisabled(-1)}"
              title="${this.customVoteDownHoverText}"
              aria-label="${this.hideVoteCount ? this.customVoteDownHoverText : downVoteCountLabel}"
              class="action-icon down-vote-icon mainIcons ${this
                .endorsementButtons == "thumbsWithColor"
                ? "thumbs-with-color-down"
                : ""}"
              @click="${this.downVote}"
              ><md-icon slot="selected">${this.endorseModeIconDown}</md-icon
              ><md-icon
                >${this.endorseModeIconDown}</md-icon
              ></md-filled-icon-button
            >
            <div
              class="action-text down-text"
              ?hidden="${this.hideVoteCount}"
              aria-hidden="true"
            >
              <span aria-hidden="true">${formattedDownVotes}</span>
            </div>
          </div>
          ${this.forceShowDebate ? this.renderDebate() : ""}
        </div>
        <div class="voteStatus" role="status" ?saved=${this.voteMessage === "pendingSaved"}>
          ${this.voteMessage ? this.t(this.voteMessage) : ""}
        </div>
      `;
    }
  }

  get isEndorsed() {
    return this.endorseValue > 0;
  }

  get isOpposed() {
    return this.endorseValue < 0;
  }

  get votingStateDisabled() {
    return this.voteDisabled(1);
  }

  private voteDisabled(value: number) {
    if (this.pending || this.allDisabled || this.votingDisabled ||
        this.post?.Group?.configuration?.canVote === false) return true;
    return voteBlockedByLimit(this.endorseValue, value, this.numberOfGroupVotes, this.maxNumberOfGroupVotes);
  }

  get onlyUpVoteShowing() {
    if (this.post && this.post.Group && this.post.Group.configuration) {
      return this.post.Group.configuration.hideDownVoteForPost;
    } else {
      return false;
    }
  }

  get hideDownVote() {
    return (
      this.post &&
      this.post.Group &&
      this.post.Group.configuration &&
      this.post.Group.configuration.hideDownVoteForPost
    );
  }

  get endorseModeIconUp() {
    return this.endorseModeIcon(this.endorsementButtons, "up");
  }

  get endorseModeIconDown() {
    return this.endorseModeIcon(this.endorsementButtons, "down");
  }

  get customVoteUpHoverText() {
    if (
      this.post &&
      this.post.Group &&
      this.post.Group.configuration &&
      this.post.Group.configuration.customVoteUpHoverText
    ) {
      return this.post.Group.configuration.customVoteUpHoverText;
    } else {
      return this.t("post.up_vote");
    }
  }

  get customVoteDownHoverText() {
    if (
      this.post &&
      this.post.Group &&
      this.post.Group.configuration &&
      this.post.Group.configuration.customVoteDownHoverText
    ) {
      return this.post.Group.configuration.customVoteDownHoverText;
    } else {
      return this.t("post.down_vote");
    }
  }

  _goToPostIfNotHeader() {
    if (!this.headerMode) {
      YpNavHelpers.goToPost(this.post.id);
    }
  }

  get hideDebate() {
    return (
      this.post?.Group?.configuration?.disablePostPageLink ||
      this.post?.Group?.configuration?.resourceLibraryLinkMode ||
      (!this.forceShowDebate &&
      (!this.wide ||
        this.forceSmall ||
        this.headerMode ||
        (this.post &&
          this.post.Group &&
          this.post.Group.configuration &&
          this.post.Group.configuration.hideDebate) ||
        (this.post &&
          this.post.Group &&
          this.post.Group.configuration &&
          this.post.Group.configuration.hideDebateIcon)))
    );
  }

  endorseModeIcon(endorsementButtons: string, upDown: string) {
    if (endorsementButtons == "thumbs" && upDown == "up") {
      return "thumb_up";
    } else if (endorsementButtons == "thumbs" && upDown == "down") {
      return "thumb_down";
    } else if (endorsementButtons == "thumbsWithColor" && upDown == "up") {
      return "thumb_up";
    } else if (endorsementButtons == "thumbsWithColor" && upDown == "down") {
      return "thumb_down";
    } else if (endorsementButtons == "hearts" && upDown == "up") {
      return "favorite";
    } else if (endorsementButtons == "hearts" && upDown == "down") {
      return "do_not_disturb";
    } else if (endorsementButtons == "hats" && upDown == "up") {
      return "keyboard_arrow_up";
    } else if (endorsementButtons == "hats" && upDown == "down") {
      return "keyboard_arrow_down";
    } else if (endorsementButtons == "arrows" && upDown == "up") {
      return "arrow_upward";
    } else if (endorsementButtons == "arrows" && upDown == "down") {
      return "arrow_downward";
    }
    return undefined;
  }

  private resumeEndorsement = (event?: CustomEvent<number>) => {
    // A replacement card may mount after the session response. Wait for its
    // current settings, and let a pending group vote settle before trying.
    if (!this.isConnected || !this.post || this.isUpdatePending || this.onlyShowDebate ||
        this.hidden || (event && event.detail !== this.post.id) || this.pending) return;
    const intent = window.appUser?.takeLoginEndorsement?.(this.post);
    if (!intent || (intent.value < 0 && this.hideDownVote)) return;
    this.syncVote();
    void this.generateEndorsement(intent.value, intent.fingerprint);
  };

  override updated(changed: PropertyValues<this>) {
    super.updated(changed);
    if (window.appUser?.loginForEndorseParams) this.resumeEndorsement();
  }

  async generateEndorsement(value: number, loginFingerprint?: Record<string, unknown>) {
    if (!this.post || this.voteDisabled(value) || (value !== 1 && value !== -1)) return;
    const post = this.post;
    const user = window.appUser;
    if (!user.loggedIn() || !user.user) {
      user.loginForEndorse(post, value);
      return;
    }
    const ownerId = user.user.id;
    const signal = this.connectionSignal;
    const groupId = post.group_id;
    const limited = this.maxNumberOfGroupVotes !== 0;
    const release = claimVote(ownerId, post.id, limited ? groupId : undefined);
    if (!release) return;
    const current = () => user.user?.id === ownerId && post === this.post && post.group_id === groupId;
    const previous = this.endorseValue;
    const method = previous === value ? "DELETE" : "POST";
    this.voteMessage = undefined;
    try {
      const offline = window.appGlobals.offline;
      const earlier = offline?.pendingVote(post.id);
      const fingerprint = loginFingerprint ?? await user.getBrowserFingerprintData("endorsement");
      if (signal.aborted || !current() || !this.isConnected) return;
      const body = { post_id: post.id, value, ...fingerprint };
      if (!navigator.onLine) {
        const saved = await offline?.save({
          kind: "vote", targetId: post.id, groupId: post.group_id, method,
          groupName: post.Group?.id === post.group_id ? post.Group.name : undefined,
          groupVoteLimit: this.maxNumberOfGroupVotes || undefined,
          body: JSON.stringify(body), summary: post.name,
        }, ownerId);
        if (current()) this.voteMessage = saved ? "pendingSaved" : "pendingSaveFailed";
        return;
      }
      const send = async (reservation?: OnlineGroupVote) => {
        const complete = async () => {
          if (earlier) await offline.discard(earlier, reservation?.lock);
          return true;
        };
        if (reservation) {
          const reason = checkVote({ targetId: post.id, groupId, method }, value, reservation.settings);
          // Another tab may have completed a replay while we waited. A
          // switch must subtract the old vote from a current baseline.
          if (reason === "recorded" || this.endorseValue !== previous) {
            const snapshot = await window.serverApi.getPost(post.id, true).catch(() => null);
            if (!reservation.active()) return false;
            if (!applyVoteTotals(snapshot, post.id, groupId, post)) window.appGlobals.groupNeedsRefresh = true;
          }
          // Never toggle a vote that another tab already made or changed.
          if (reason === "recorded") return complete();
          if (reason) {
            this.voteMessage = reason === "limit" ? "pendingLimit" : "voteFailed";
            return false;
          }
        }
        // A finished replay removes its entry. A different revision still in
        // storage represents a newer choice or an unresolved send.
        const latest = offline?.pendingVote(post.id);
        if (latest && (!earlier || latest.revision !== earlier.revision || latest.createdAt !== earlier.createdAt)) {
          this.voteMessage = "pendingChanged";
          return false;
        }
        const baseline = captureVoteBaseline(post.id, groupId, post);
        const result = await window.serverApi.endorsePost(post.id, method, body, ownerId, groupId);
        if (user.user?.id !== ownerId) return false;
        if (!isConfirmedVote(result, post.id, method === "DELETE" ? 0 : value, ownerId)) {
          if (current()) this.voteMessage = result?.code === "GROUP_VOTE_LIMIT" ? "pendingLimit" :
            result?.code === "GROUP_VOTING_CLOSED" ? "votingDisabled" : "voteFailed";
          return false;
        }
        await confirmVote(result, baseline);
        return complete();
      };
      // Even an unlimited group must serialize against a saved vote for this post.
      if (limited || earlier) {
        await withOnlineGroupVote({
          ownerId, groupId, postId: post.id, signal,
          current: () => current() && this.isConnected && !this.allDisabled && !this.votingDisabled,
        }, send);
      } else {
        await send();
      }
    } catch {
      if (current()) this.voteMessage = "voteFailed";
    } finally {
      release();
    }
  }

  upVote(event?: Event) {
    this.vote(1, event);
  }

  downVote(event?: Event) {
    this.vote(-1, event);
  }

  private vote(value: number, event?: Event) {
    // Material's toggle would otherwise select the button before confirmation.
    event?.preventDefault();
    event?.stopPropagation();
    if (this.voteDisabled(value)) return;
    void this.generateEndorsement(value);
    window.appGlobals.activity("clicked", value > 0 ? "endorse_up" : "endorse_down", this.post.id);
  }
}
