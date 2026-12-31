import { css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { join } from "lit/directives/join.js";
import { repeat } from "lit/directives/repeat.js";
import { YpBaseElement } from "../common/yp-base-element.js";
import { pendingIdeaSummary } from "../yp-post/idea-preview.js";

@customElement("yp-pending-submissions")
export class YpPendingSubmissions extends YpBaseElement {
  @state() private items: YpPendingSubmission[] = [];
  @state() private sending?: string;
  @state() private removing?: string;
  @state() private message?: string;

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener("yp-logged-in", this.accountChanged);
    this.addGlobalListener("yp-pending-changed", this.refresh);
    this.refresh();
  }

  override disconnectedCallback() {
    this.removeGlobalListener("yp-logged-in", this.accountChanged);
    this.removeGlobalListener("yp-pending-changed", this.refresh);
    super.disconnectedCallback();
  }

  private get dialog() {
    return this.shadowRoot?.querySelector("dialog");
  }

  private accountChanged = () => {
    this.dialog?.close();
    this.message = this.removing = undefined;
    this.refresh();
  };

  private refresh = () => {
    // A vote in another tab can replace an item under the same storage key.
    this.removing = undefined;
    this.items = window.appGlobals?.offline?.pending() ?? [];
    if (!this.items.length) this.dialog?.close();
  };

  private open() {
    this.refresh();
    if (!this.items.length) return;
    this.removing = this.message = undefined;
    this.dialog?.showModal();
  }

  private async send(item: YpPendingSubmission) {
    if (this.sending || !navigator.onLine) return;
    this.sending = item.key;
    this.removing = this.message = undefined;
    try {
      const result = await window.appGlobals.offline.send(item);
      if (item.ownerId !== window.appUser.user?.id) return;
      if (result === "sent") {
        this.message = "storedDataSent";
        if (!this.dialog?.open) this.fireGlobal("yp-open-toast", { text: this.t(this.message) });
      } else {
        this.message = {
          account: "pendingAccount", changed: "pendingChanged", failed: "pendingFailure",
          limit: item.kind === "post" ? "pendingIdeaLimit" : "pendingLimit",
          closed: "pendingRestricted", recorded: "pendingRecorded",
        }[result];
      }
    } finally {
      this.sending = undefined;
      this.refresh();
    }
  }

  private async discard(item: YpPendingSubmission) {
    this.message = undefined;
    const version = item.revision ?? item.key;
    if (this.removing !== version) {
      this.removing = version;
      return;
    }
    this.removing = undefined;
    const removed = await window.appGlobals.offline.discard(item);
    if (item.ownerId !== window.appUser.user?.id) return;
    if (!removed) this.message = "pendingChanged";
    this.refresh();
  }

  private renderDetails(item: YpPendingSubmission) {
    const groupId = item.kind === "vote" ? item.groupId : item.targetId;
    const details = [];
    // Keep # with the digits even beside a right-to-left name.
    const id = (value: number) => html`<bdi dir="ltr">#${value}</bdi>`;
    const reference = (key: string, value: number) => html`${this.t(key)}&nbsp;${id(value)}`;
    if (groupId) {
      const name = typeof item.movedToGroup === "string"
        ? item.movedToGroup.replace(/#\d+$/, "").trimEnd() : item.groupName;
      details.push(name
        ? html`${this.t("groupHeader")} <bdi>${name} ${id(groupId)}</bdi>`
        : reference("groupHeader", groupId));
    }

    let title: string;
    let summary = item.summary;
    if (item.kind === "post") {
      title = this.t("pendingPost");
      const { currentGroup, cache } = window.appGlobals;
      const group = currentGroup?.id === item.targetId ? currentGroup : cache?.groupItemsCache[item.targetId];
      summary = pendingIdeaSummary(item.body, group?.configuration?.structuredQuestionsJson,
        key => this.t(key), item.summaryExcludesHiddenAnswers === true ? item.summary : undefined);
    } else {
      // The queue validates the target and JSON before returning a point or vote.
      const { value, postId, audioId, videoId } = JSON.parse(item.body);
      const idea = item.kind === "vote" ? item.targetId : postId;
      details.push(reference("post.yourPost", idea));
      if (item.kind === "point") {
        title = this.t("pendingPoint");
        if (value === 1 || value === -1) {
          title += " · " + this.t(value === 1 ? "pointForShort" : "pointAgainstShort");
        }
        if (Number.isSafeInteger(audioId) && audioId > 0) {
          details.push(reference("uploadAudio", audioId));
        }
        if (Number.isSafeInteger(videoId) && videoId > 0) {
          details.push(reference("uploadVideo", videoId));
        }
      } else {
        title = this.t(item.method === "DELETE" ? "pendingRemoveVote" : value > 0 ? "post.up_vote" : "post.down_vote");
      }
    }

    return html`
      <strong>${title}</strong>
      <p class="destination">${join(details, " · ")}</p>
      ${summary ? html`<p dir="auto">${summary}</p>` : nothing}
    `;
  }

  static override get styles() {
    return [super.styles, css`
      .review {
        position: fixed;
        z-index: 20;
        inset-inline-end: 16px;
        bottom: calc(16px + env(safe-area-inset-bottom));
        max-width: calc(100vw - 32px);
        box-shadow: 0 2px 10px rgb(0 0 0 / 16%);
      }
      dialog {
        box-sizing: border-box;
        width: min(32rem, calc(100% - 24px));
        padding: 24px;
        border: 0;
        border-radius: 24px;
        color: var(--md-sys-color-on-surface);
        background: var(--md-sys-color-surface-container-high, Canvas);
        overflow-wrap: anywhere;
        line-height: 1.5;
      }
      dialog::backdrop { background: rgb(0 0 0 / 44%); }
      h2, p { margin: 0 0 12px; }
      .destination { color: var(--md-sys-color-on-surface-variant); font-size: 0.9375rem; }
      ul { padding: 0; margin: 0; list-style: none; }
      li { border-top: 1px solid var(--md-sys-color-outline-variant); padding-block: 12px; }
      button {
        font: inherit;
        font-weight: 600;
        min-height: 44px;
        cursor: pointer;
        padding: 8px 16px;
        border: 0;
        border-radius: 24px;
        background: var(--md-sys-color-primary);
        color: var(--md-sys-color-on-primary);
      }
      button:focus-visible { outline: 3px solid var(--md-sys-color-primary); outline-offset: 3px; }
      button:disabled { opacity: .65; cursor: default; }
      .secondary { color: var(--md-sys-color-primary); background: transparent; }
      .warning { color: var(--md-sys-color-error); }
      .buttons { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    `];
  }

  override render() {
    if (!this.items.length) return nothing;
    return html`
      <button class="review" aria-haspopup="dialog" @click=${this.open}>
        ${this.t("pendingReview")} (${this.items.length})
      </button>
      <dialog aria-labelledby="pendingTitle" dir=${this.rtl ? "rtl" : "ltr"}>
        <h2 id="pendingTitle">${this.t("pendingReview")}</h2>
        <p>${this.t(navigator.onLine ? "pendingConfirm" : "pendingOffline")}</p>
        <div role="status">${this.message ? this.t(this.message) : nothing}</div>
        <ul>
          ${repeat(this.items, item => item.key, item => html`
            <li>
              ${this.renderDetails(item)}
              ${item.status === "unconfirmed" && this.sending !== item.key
                ? html`<p class="warning">${this.t("pendingUnconfirmed")}</p>` : nothing}
              <div class="buttons">
                ${this.removing === (item.revision ?? item.key)
                  ? html`<button @click=${() => this.removing = undefined}>${this.t("cancel")}</button>`
                  : html`<button ?disabled=${!!this.sending || !navigator.onLine}
                      @click=${() => this.send(item)}>
                      ${this.t(this.sending === item.key ? "pendingSending" : "pendingSend")}
                    </button>`}
                <button class="secondary" ?disabled=${!!this.sending}
                  @click=${() => this.discard(item)}>
                  ${this.t(this.removing === (item.revision ?? item.key) ? "pendingConfirmDiscard" : "pendingDiscard")}
                </button>
              </div>
            </li>
          `)}
        </ul>
        <button class="secondary" @click=${() => this.dialog?.close()}>${this.t("close")}</button>
      </dialog>
    `;
  }
}
