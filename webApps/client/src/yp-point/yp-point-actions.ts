import type { ShareMenuShareEvent } from "share-menu/share-menu.js";
import { html, css, nothing, PropertyValues } from "lit";
import { property, customElement, state } from "lit/decorators.js";

import "@material/web/iconbutton/icon-button.js";

import { YpBaseElement } from "../common/yp-base-element.js";

@customElement("yp-point-actions")
export class YpPointActions extends YpBaseElement {
  @property({ type: Object })
  point: YpPointData | undefined;

  @property({ type: Boolean })
  hideNotHelpful = false;

  @property({ type: Boolean })
  isUpVoted = false;

  @property({ type: Boolean })
  isDownVoted = false;

  @property({ type: Boolean })
  allDisabled = false;

  @property({ type: Boolean })
  hideSharing = false;

  @property({ type: Object })
  configuration: YpGroupConfiguration | undefined;

  @property({ type: Number })
  pointQualityValue: number | undefined;

  @property({ type: String })
  pointUrl: string | undefined;

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          min-width: 125px;
        }

        .action-text {
          font-size: 16px;
          padding-top: 8px;
          padding-left: 6px;
        }

        md-icon-button[down-voted] {
          --md-sys-color-primary: var(--yp-sys-color-down);
        }

        md-icon-button[up-voted] {
          --md-sys-color-primary: var(--yp-sys-color-up);
        }

        [role="status"] {
          font-size: 0.875rem;
          line-height: 1.45;
          color: var(--md-sys-color-error);
        }

        .all-actions {
          padding-right: 8px;
          margin-top: 8px;
        }

        .shareIcon {
          text-align: right;
        }

        .shareIcon[up-voted] {
        }

        [hidden] {
          display: none !important;
        }

        .point-down-vote-icon {
          margin-left: 16px;
        }
      `,
    ];
  }

  override render() {
    return this.point
      ? html`
          <div
            class="all-actions layout horizontal center-center" aria-busy=${this.pending}
            ?hidden="${this.hideNotHelpful}"
          >
            <div id="actionUp" class="actionUp layout horizontal">
              <md-icon-button
                toggle
                ?selected="${this.pointQualityValue
                  ? this.pointQualityValue > 0
                  : false}"
                aria-label="${this.t("point.helpful")}"
                ?disabled="${this.allDisabled || this.pending}"
                ?up-voted="${this.isUpVoted}"
                class="point-up-vote-icon myButton"
                @click="${this.pointHelpful}"
                ><md-icon>arrow_upward</md-icon></md-icon-button
              >
              <div class="action-text action-up layouthorizontal ">
                ${this.point.counter_quality_up}
              </div>
            </div>
            <div id="actionDown" class="actionDown layout horizontal">
              <md-icon-button
                toggle
                ?selected="${this.pointQualityValue
                  ? this.pointQualityValue < 0
                  : false}"
                aria-label="${this.t("point.not_helpful")}"
                ?down-voted="${this.isDownVoted}"
                ?disabled="${this.allDisabled || this.pending}"
                class="point-down-vote-icon myButton"
                @click="${this.pointNotHelpful}"
                ><md-icon>arrow_downward</md-icon></md-icon-button
              >
              <div class="action-text">${this.point.counter_quality_down}</div>
            </div>
          </div>
          <div role="status">${this.failed ? this.t("voteFailed") : nothing}</div>
        `
      : nothing;
  }

  get masterHideSharing() {
    return (
      this.hideSharing || (this.configuration && this.configuration.hideSharing)
    );
  }

  _shareTap(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    const id = this.point?.id;
    const url = this.pointUrl;
    if (!id || !url) return;
    window.appGlobals.activity("pointShareHeaderOpen", undefined, id);
    window.appDialogs.getDialogAsync("shareDialog", (dialog: YpShareDialogData) => {
      dialog.open(url, this.t("sharePoint"), "", ({ detail }: ShareMenuShareEvent) => {
        window.appGlobals.activity("pointShared", detail.target ?? detail.origin, id);
      });
    });
  }

  @state() private pending = false;
  @state() private failed = false;
  private loginPointId?: number;

  override connectedCallback() {
    super.connectedCallback();
    this.addGlobalListener("yp-got-endorsements-and-qualities", this.syncQuality);
    this.syncQuality();
  }

  override disconnectedCallback() {
    this.removeGlobalListener("yp-got-endorsements-and-qualities", this.syncQuality);
    super.disconnectedCallback();
  }

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed);
    if (changed.has("point")) {
      this.failed = false;
      this.syncQuality();
    }
  }

  private syncQuality = () => {
    const user = window.appUser;
    const vote = this.point && user?.loggedIn() && user.pointQualitiesIndex[this.point.id];
    this.pointQualityValue = vote ? Math.sign(vote.value) : undefined;
    this.isUpVoted = this.pointQualityValue === 1;
    this.isDownVoted = this.pointQualityValue === -1;
  };

  async generatePointQuality(value: number) {
    const point = this.point;
    if (!point || this.allDisabled || this.pending || (value !== 1 && value !== -1)) return;
    const user = window.appUser;
    if (!user.loggedIn() || !user.user) {
      this.loginPointId = point.id;
      user.loginForPointQuality(this, { value });
      return;
    }
    const userId = user.user.id;
    const method = this.pointQualityValue === value ? "DELETE" : "POST";
    this.pending = true;
    this.failed = false;
    try {
      const fingerprint = await user.getBrowserFingerprintData("quality");
      if (user.user?.id !== userId || point !== this.point || !this.isConnected) return;
      const result: YpPointQualityResponse | null = await window.serverApi.setPointQuality(
        point.id, method, { point_id: point.id, value, ...fingerprint }
      );
      if (user.user?.id !== userId) return;
      if (!result?.pointQuality || Number(result.pointQuality.point_id) !== point.id ||
          result.pointQuality.value !== (method === "DELETE" ? 0 : value)) {
        this.failed = point === this.point;
        return;
      }
      const { pointQuality, oldPointQualityValue: old } = result;
      point.counter_quality_up = Math.max(0,
        (point.counter_quality_up || 0) - Number(old > 0) + Number(pointQuality.value > 0));
      point.counter_quality_down = Math.max(0,
        (point.counter_quality_down || 0) - Number(old < 0) + Number(pointQuality.value < 0));
      user.updatePointQualityForPost(point.id, pointQuality);
      this.syncQuality();
      if (point === this.point) this.fire("changed");
    } catch {
      if (user.user?.id === userId && point === this.point) this.failed = true;
    } finally {
      this.pending = false;
    }
  }

  generatePointQualityFromLogin(value: number) {
    if (this.isConnected && this.point && this.point.id === this.loginPointId &&
        !window.appUser.pointQualitiesIndex[this.point.id]?.value) {
      void this.generatePointQuality(value);
    }
    this.loginPointId = undefined;
  }

  pointHelpful(event?: Event) {
    this.vote(1, event);
  }

  pointNotHelpful(event?: Event) {
    this.vote(-1, event);
  }

  private vote(value: number, event?: Event) {
    event?.preventDefault();
    event?.stopPropagation();
    if (!this.point || this.allDisabled || this.pending) return;
    void this.generatePointQuality(value);
    window.appGlobals.activity("clicked", value > 0 ? "pointHelpful" : "pointNotHelpful", this.point.id);
  }
}
