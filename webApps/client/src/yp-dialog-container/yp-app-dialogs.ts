import "@material/web/button/text-button.js";
import { html, css, type LitElement, nothing, type TemplateResult } from 'lit';
import { property, customElement, state } from 'lit/decorators.js';
import type { Dialog } from "@material/web/dialog/internal/dialog.js";
import "@material/web/dialog/dialog.js";
import { YpBaseElement } from '../common/yp-base-element.js';
import { loadElement, type LoadModule } from '../common/LazyViews.js';
import '../yp-app/yp-snackbar.js';
import type { YpSnackbar } from '../yp-app/yp-snackbar.js';
import './yp-confirmation-dialog.js';
import '../yp-api-action-dialog/yp-api-action-dialog.js';

type DialogLoad = { loading?: boolean; retry?: () => void; onDismiss?: () => void };

// These slots remain mounted when renderSelectedDialog switches views.
const independentDialogs = new Set([
  "missingEmail", "registrationQuestions", "apiActionDialog", "magicTextDialog", "mediaRecorder",
]);

const dialogs: Record<string, [string, LoadModule]> = {
  userLogin: ["yp-login", () => import("../yp-user/yp-login.js")],
  userEdit: ["yp-user-edit", () => import("../yp-user/yp-user-edit.js")],
  userImageEdit: ["yp-post-user-image-edit", () => import("../yp-post/yp-post-user-image-edit.js")],
  postEdit: ["yp-post-edit", () => import("../yp-post/yp-post-edit.js")],
  shareDialog: ["yp-share-dialog", () => import("../common/yp-share-dialog.js")],
  emojiDialog: ["yp-emoji-dialog", () => import("../common/yp-emoji-dialog.js")],
  forgotPassword: ["yp-forgot-password", () => import("../yp-user/yp-forgot-password.js")],
  resetPassword: ["yp-reset-password", () => import("../yp-user/yp-reset-password.js")],
  missingEmail: ["yp-missing-email", () => import("../yp-user/yp-missing-email.js")],
  registrationQuestions: ["yp-registration-questions-dialog", () => import("../yp-user/yp-registration-questions-dialog.js")],
  acceptInvite: ["yp-accept-invite", () => import("../yp-user/yp-accept-invite.js")],
  userDeleteOrAnonymize: ["yp-user-delete-or-anonymize", () => import("../yp-user/yp-user-delete-or-anonymize.js")],
  categoryEdit: ["yp-category-edit", () => import("../yp-category/yp-category-edit.js")],
  groupCloneDialog: ["yp-group-clone-dialog", () => import("../admin/yp-group-clone-dialog.js")],
  autoTranslateDialog: ["yp-autotranslate-dialog", () => import("./yp-autotranslate-dialog.js")],
  pageDialog: ["yp-page-dialog", () => import("../yp-page/yp-page-dialog.js")],
  magicTextDialog: ["yp-magic-text-dialog", () => import("../yp-magic-text/yp-magic-text-dialog.js")],
  mediaRecorder: ["yp-media-recorder", () => import("../yp-media-recorder/yp-media-recorder.js")],
  ratings: ["yp-dialog-ratings", () => import("../yp-rating/yp-dialog-ratings.js")],
  notificationToast: ["ac-notification-toast", () => import("../ac-notifications/ac-notification-toast.js")],
};

@customElement('yp-app-dialogs')
export class YpAppDialogs extends YpBaseElement {
  @property({ type: String })
  selectedDialog: string | undefined;

  @property({ type: Boolean })
  confirmationDialogOpen = false;

  @property({ type: Boolean })
  pageDialogOpen = false;

  @property({ type: Boolean })
  magicTextDialogOpen = false;

  @property({ type: Boolean })
  mediaRecorderOpen = false;

  @property({ type: Boolean })
  loadingDialogOpen = false;

  @property({ type: Boolean })
  needsPixelCookieConfirm = false;

  @property({ type: Boolean })
  apiActionDialogOpen = false;

  @property({ type: Boolean })
  registrationQuestionsOpen = false;

  @property({ type: Boolean })
  autoTranslateDialogOpen = false;

  @property({ type: Boolean })
  hasLoggedInUser = false;

  private readonly loads = new Map<string, DialogLoad>();
  private notificationSession = 0;
  @state() private missingEmailOpen = false;
  @state() private failedLoad?: DialogLoad;

  facebookPixelTrackingId: string | undefined;

  static override get styles() {
    return [
      super.styles,
      css`
        /* Material renders its scrim outside the native modal top layer.
           Keep it above the fixed app bar, including while it animates. */
        :host {
          position: relative;
          z-index: 1000;
        }

        .loadStatus {
          position: fixed;
          z-index: 1000;
          inset: auto 1rem 1rem;
          margin-inline: auto;
          max-width: 32rem;
          padding: 1rem;
          border-radius: 1rem;
          color: var(--md-sys-color-on-surface);
          background: var(--md-sys-color-surface-container-high);
          box-shadow: 0 2px 10px rgb(0 0 0 / 15%);
        }

        .loadStatus .loadActions {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
          margin-block-start: 0.5rem;
        }

        .trackingInfo,
        #pixelTrackingCookieConfirm {
          color: var(--md-sys-color-primary-on-container);
          background-color: var(--md-sys-color-primary-container);
        }

        .trackingInfo {
          margin-bottom: 16px;
          font-size: 16px;
        }

        md-text-button {
          margin-right: 12px;
          text-align: center;
        }
      `,
    ];
  }

  renderSelectedDialog() {
    let selectedDialog: TemplateResult<any> | {} = nothing;

    switch (this.selectedDialog) {
      case 'userLogin':
        selectedDialog = html`
          <yp-login
            dialogMode
            id="userLogin"
            @yp-forgot-password="${this._forgotPassword}"></yp-login>
        `;
        break;
      case 'forgotPassword':
        selectedDialog = html`
          <yp-forgot-password id="forgotPassword"></yp-forgot-password>
        `;
        break;
      case 'resetPassword':
        selectedDialog = html`
          <yp-reset-password id="resetPassword"></yp-reset-password>
        `;
        break;
      case 'ratings':
        selectedDialog = html`
          <yp-dialog-ratings id="ratings"></yp-dialog-ratings>
        `;
        break;
      case 'acceptInvite':
        selectedDialog = html`
          <yp-accept-invite id="acceptInvite"></yp-accept-invite>
        `;
        break;
      case 'emojiDialog':
        selectedDialog = html`
          <yp-emoji-dialog id="emojiDialog"></yp-emoji-dialog>
        `;
        break;
      case 'postEdit':
        selectedDialog = html` <yp-post-edit id="postEdit"></yp-post-edit> `;
        break;
      case 'userImageEdit':
        selectedDialog = html`
          <yp-post-user-image-edit id="userImageEdit"></yp-post-user-image-edit>
        `;
        break;
      case 'userEdit':
        selectedDialog = html`
          <yp-user-edit id="userEdit" method="PUT"></yp-user-edit>
        `;
        break;
      case 'categoryEdit':
        selectedDialog = html`
          <yp-category-edit id="categoryEdit"></yp-category-edit>
        `;
        break;
      case 'shareDialog':
        selectedDialog = html`
          <yp-share-dialog id="shareDialog"></yp-share-dialog>
        `;
        break;
      case 'userDeleteOrAnonymize':
        selectedDialog = html`
          <yp-user-delete-or-anonymize
            id="userDeleteOrAnonymize"></yp-user-delete-or-anonymize>
        `;
        break;
      case 'groupCloneDialog':
        selectedDialog = html`
          <yp-group-clone-dialog id="groupCloneDialog"></yp-group-clone-dialog>
        `;
        break;
    }

    return selectedDialog;
  }

  override render() {
    return html`
      ${this.hasLoggedInUser
        ? html`
            <ac-notification-toast
              id="notificationToast"></ac-notification-toast>
          `
        : nothing}
      ${this.needsPixelCookieConfirm
        ? html`
            <yp-snackbar
              id="pixelTrackingCookieConfirm"
              .labelText="${this.t('facebookTrackingToastInfo')}"
              timeoutMs="-1">
              <md-text-button
                slot="dismiss"
                @click="${this._disableFaceookPixelTracking}">${this.t('disableFacebookTracking')}</md-text-button>
              <md-text-button
                slot="action"
                @click="${this._agreeToFacebookPixelTracking}">${this.t('iAgree')}</md-text-button>
            </yp-snackbar>
          `
        : nothing}

      ${this.apiActionDialogOpen
        ? html`
            <yp-api-action-dialog
              id="apiActionDialog"
              @close="${this._closeActionDialog}"
            ></yp-api-action-dialog>
          `
        : nothing}

      ${this.pageDialogOpen
        ? html` <yp-page-dialog id="pageDialog"></yp-page-dialog> `
        : nothing}

      ${this.missingEmailOpen
        ? html`<yp-missing-email id="missingEmail"></yp-missing-email>`
        : nothing}
      ${this.registrationQuestionsOpen
        ? html`
            <yp-registration-questions-dialog
              id="registrationQuestions"
              @close="${this._closeRegistrationQuestionsDialog}"
            ></yp-registration-questions-dialog>
          `
        : nothing}

      <yp-snackbar id="masterToast"></yp-snackbar>

      ${this.renderSelectedDialog()}

      ${this.magicTextDialogOpen
        ? html`
            <yp-magic-text-dialog id="magicTextDialog"></yp-magic-text-dialog>
          `
        : nothing}
      ${this.confirmationDialogOpen
        ? html`
            <yp-confirmation-dialog
              id="confirmationDialog"></yp-confirmation-dialog>
          `
        : nothing}
      ${this.autoTranslateDialogOpen
        ? html`
            <yp-autotranslate-dialog
              id="autoTranslateDialog"></yp-autotranslate-dialog>
          `
        : nothing}
      ${this.mediaRecorderOpen
        ? html` <yp-media-recorder id="mediaRecorder"></yp-media-recorder> `
        : nothing}

      ${this.loadingDialogOpen ? html`
        <div class="loadStatus" role="status" id="loadingDialog">
          <md-linear-progress indeterminate aria-label=${this.t("Loading")}></md-linear-progress>
        </div>` : nothing}
      ${this.failedLoad?.retry ? html`
        <div class="loadStatus" role="alert">
          ${this.t("featureLoadError")}
          <div class="loadActions">
            <md-text-button class="retryFeature" @click=${this.failedLoad.retry}>${this.t("retryAction")}</md-text-button>
            <md-text-button @click=${this.dismissFailure}>${this.t("close")}</md-text-button>
          </div>
        </div>` : nothing}
    `;
  }

  override connectedCallback() {
    super.connectedCallback();
    let userId = window.appUser?.user?.id;
    this.addGlobalListener("yp-logged-in", (event: CustomEvent<YpUserData | null>) => {
      // A public link can start loading before the first anonymous login check.
      // Only cancel a request when we actually leave a signed-in session.
      const nextId = event.detail?.id;
      if (userId !== nextId) {
        this.notificationSession++;
        this.hasLoggedInUser = false;
      }
      if (userId != null && userId !== nextId) {
        this.resetRequests();
      }
      userId = nextId;
    });
    this.fireGlobal('yp-app-dialogs-ready', this);
  }

  override disconnectedCallback() {
    this.resetRequests();
    this.notificationSession++;
    this.hasLoggedInUser = false;
    super.disconnectedCallback();
  }

  async openPixelCookieConfirm(facebookPixelTrackingId: string) {
    this.facebookPixelTrackingId = facebookPixelTrackingId;
    this.needsPixelCookieConfirm = true;
    await this.updateComplete;
    (this.$$('#pixelTrackingCookieConfirm') as YpSnackbar).open = true;
  }

  _disableFaceookPixelTracking() {
    localStorage.setItem('disableFacebookPixelTracking', 'true');
    (this.$$('#pixelTrackingCookieConfirm') as YpSnackbar).open = false;
  }

  _agreeToFacebookPixelTracking() {
    localStorage.setItem('consentGivenForFacebookPixelTracking', 'true');
    if (this.facebookPixelTrackingId)
      window.appGlobals.analytics.setCommunityPixelTracker(
        this.facebookPixelTrackingId
      );
    (this.$$('#pixelTrackingCookieConfirm') as YpSnackbar).open = false;
  }

  closeDialog(idName: string) {
    const element = this.$$('#' + idName) as (HTMLElement & {
      close?: () => void;
      open?: boolean;
    });
    if (element) {
      if (typeof element.close === 'function') {
        element.close();
      } else {
        element.open = false;
      }
    } else {
      console.error('Did not find dialog to close: ' + idName);
    }
  }

  dialogClosed(event: CustomEvent) {
    if (event.detail.name === this.selectedDialog) {
      this.selectedDialog = undefined;
    }
  }

  _closeActionDialog() {
    this.apiActionDialogOpen = false;
  }

  _closeRegistrationQuestionsDialog() {
    this.registrationQuestionsOpen = false;
  }

  private beginLoad(slot: string, onDismiss?: () => void) {
    const previous = this.loads.get(slot);
    const load: DialogLoad = { onDismiss };
    this.loads.set(slot, load);
    this.cancelLoad(previous);
    this.updateLoadStatus();
    return load;
  }

  private updateLoadStatus() {
    const loads = [...this.loads.values()];
    this.loadingDialogOpen = loads.some(load => load.loading);
    this.failedLoad = loads.find(load => load.retry);
  }

  private cancelLoad(load?: DialogLoad) {
    if (!load) return;
    const { onDismiss } = load;
    load.retry = load.onDismiss = undefined;
    onDismiss?.();
  }

  private dismissFailure() {
    this.cancelLoad(this.failedLoad);
    this.updateLoadStatus();
  }

  private resetRequests() {
    const pending = [...this.loads.values()];
    this.loads.clear();
    for (const load of pending) this.cancelLoad(load);
    this.updateLoadStatus();
    this.missingEmailOpen = this.registrationQuestionsOpen = false;
  }

  async loadDataViz() {
    const load = this.beginLoad("dataViz");
    try {
      await loadElement("yp-group-data-viz", () => import("./yp-dialog-container-data-viz.js"));
    } catch {
      load.retry = () => this.loadDataViz();
      this.updateLoadStatus();
    }
  }

  getRatingsDialogAsync<T>(callback: (dialog: T) => unknown) {
    return this.getDialogAsync('ratings', callback);
  }

  getMediaRecorderAsync<T>(callback: (dialog: T) => unknown) {
    return this.getDialogAsync('mediaRecorder', callback);
  }

  private renderDialog(idName: string) {
    switch (idName) {
      case 'pageDialog': this.pageDialogOpen = true; break;
      case 'confirmationDialog': this.confirmationDialogOpen = true; break;
      case 'autoTranslateDialog': this.autoTranslateDialogOpen = true; break;
      case 'apiActionDialog': this.apiActionDialogOpen = true; break;
      case 'missingEmail': this.missingEmailOpen = true; break;
      case 'registrationQuestions': this.registrationQuestionsOpen = true; break;
      case 'magicTextDialog': this.magicTextDialogOpen = true; break;
      case 'mediaRecorder': this.mediaRecorderOpen = true; break;
      case 'notificationToast': this.hasLoggedInUser = true; break;
      case 'masterToast': break;
      default:
        this.pageDialogOpen = false;
        this.confirmationDialogOpen = false;
        this.autoTranslateDialogOpen = false;
        this.selectedDialog = idName;
    }
  }

  async getDialogAsync<T>(idName: string, callback: (dialog: T) => unknown, onDismiss?: () => void) {
    const toast = idName === 'notificationToast' || idName === 'masterToast';
    const slot = independentDialogs.has(idName) ? idName : "selected";
    const request = toast ? undefined : this.beginLoad(slot, onDismiss);
    // Notifications can coexist with dialogs but cannot outlive their session,
    // even if the same user signs in again before the import completes.
    const session = this.notificationSession;
    const active = () => this.isConnected && (!request || request === this.loads.get(slot)) &&
      (idName !== 'notificationToast' || session === this.notificationSession);
    const entry = Object.prototype.hasOwnProperty.call(dialogs, idName) && dialogs[idName];
    if (entry && !customElements.get(entry[0])) {
      const timer = setTimeout(() => {
        if (request && active()) {
          request.loading = true;
          this.updateLoadStatus();
        }
      }, 200);
      try {
        await loadElement(...entry);
      } catch (error) {
        console.warn("Failed to load dialog " + idName, error);
        if (request && active()) {
          request.retry = () => {
            if (!active() || !request.retry) return;
            // An explicit retry carries the same action into the new request.
            request.onDismiss = undefined;
            void this.getDialogAsync(idName, callback, onDismiss);
          };
        }
        return;
      } finally {
        clearTimeout(timer);
        if (request && active()) {
          request.loading = false;
          this.updateLoadStatus();
        }
      }
    }
    if (!active()) return;
    this.renderDialog(idName);
    await this.updateComplete;
    const element = this.shadowRoot?.getElementById(idName) as LitElement | null;
    if (!element || !customElements.get(element.localName)) {
      if (active()) {
        this.cancelLoad(request);
        console.warn("Unknown client dialog", idName);
      }
      return;
    }
    await element.updateComplete;
    if (!active()) return;
    if (!element.isConnected) {
      this.cancelLoad(request);
      return;
    }
    // Once opened, the dialog's own close handler owns cancellation.
    if (request) request.onDismiss = undefined;
    await callback(element as T);
  }

  _forgotPassword() {
    this.getDialogAsync('forgotPassword', (dialog: Dialog) => {
      dialog.open = true;
    });
  }
}
