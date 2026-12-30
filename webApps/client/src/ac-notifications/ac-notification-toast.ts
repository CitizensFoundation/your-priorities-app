import { css, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '../yp-user/yp-user-with-organization.js';
import { YpSnackbar } from '../yp-app/yp-snackbar.js';

@customElement('ac-notification-toast')
export class AcNotificationToast extends YpSnackbar {
  @property({ type: Object })
  user: YpUserData | undefined;

  @property({ type: String })
  icon: string | undefined;

  @property({ type: Boolean })
  largerFont = false;

  static override get styles() {
    return [
      super.styles,
      css`
        .icon {
          height: 32px;
          width: 32px;
          min-width: 32px;
          min-height: 32px;
        }

        .message-content { display: flex; align-items: center; gap: 0.5rem; }
        .larger-font { font-size: 1.125rem; }
      `,
    ];
  }

  protected override renderMessage() {
    return html`
      ${this.user ? html`<yp-user-with-organization class="user-info" .user=${this.user}></yp-user-with-organization>` : nothing}
      <div class="message-content message ${this.largerFont ? "larger-font" : ""}">
        ${this.icon ? html`<md-icon class="icon" aria-hidden="true">${this.icon}</md-icon>` : nothing}
        <span>${this.labelText}</span>
      </div>
    `;
  }

  openDialog(
    user: YpUserData | undefined,
    notificationText: string,
    systemNotification: boolean,
    icon: string | undefined = undefined,
    timeoutMs: number | undefined = undefined,
    largerFont: boolean | undefined = undefined
  ) {
    this.labelText = notificationText;
    this.user = systemNotification ? undefined : user;
    this.icon = icon;
    this.largerFont = !!largerFont;
    this.timeoutMs = timeoutMs ?? 5000;
    this.open = true;
  }
}
