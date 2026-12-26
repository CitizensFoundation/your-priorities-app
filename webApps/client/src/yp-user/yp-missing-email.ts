import { html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import '@material/web/button/text-button.js';
import '@material/web/textfield/outlined-text-field.js';
import '@material/web/dialog/dialog.js';

import { YpBaseElement } from '../common/yp-base-element.js';
import { Dialog } from '@material/web/dialog/internal/dialog.js';
import { TextField } from '@material/web/textfield/internal/text-field.js';


@customElement('yp-missing-email')
export class YpMissingEmail extends YpBaseElement {
  @property({ type: String })
  emailErrorMessage: string | undefined;

  @property({ type: String })
  passwordErrorMessage: string | undefined;

  @property({ type: Boolean })
  needPassword = false;

  @property({ type: Boolean })
  linkAccountText = false;

  @property({ type: Boolean })
  onlyConfirmingEmail = false;

  @property({ type: String })
  originalConfirmationEmail: string | undefined;

  @property({ type: String })
  email: string | undefined;

  @property({ type: String })
  password: string | undefined;

  @property({ type: String })
  heading: string | undefined;

  @property({ type: Object })
  target: HTMLElement | undefined;

  @state() private saving = false;
  private generation = 0;

  static override get styles() {
    return [
      super.styles,
      css`
        md-dialog {
          width: 420px;
        }

        .linkAccounts {
          padding-top: 16px;
        }

        @media (max-width: 480px) {
          md-dialog {
            padding: 0;
            margin: 0;
            width: 100%;
          }
        }

        [hidden] {
          display: none !important;
        }

        .buttons {
          margin-bottom: 8px;
          margin-right: 4px;
          text-align: center;
        }

        .setEmailInfo {
          font-size: 16px;
          font-weight: bold;
        }
      `,
    ];
  }

  override render() {
    return html`
      <div id="outer">
        <md-dialog id="dialog" @close=${this.resetLink}>
          <h2 slot="headline">${this.heading}</h2>
          <div slot="content">
          <div class="setEmailInfo">
            <span ?hidden="${!this.onlyConfirmingEmail}"
              >${this.t('user.setEmailConfirmationInfo')}</span
            >
            <span ?hidden="${this.onlyConfirmingEmail}"
              >${this.t('user.setEmailInfo')}</span
            >
          </div>
          <md-outlined-text-field
            id="email"
            @keydown="${this._onEnter}"
            type="email" required autocomplete="email" ?disabled=${this.saving}
            @input=${this.resetLink}
            ?error=${!!this.emailErrorMessage}
            .label="${this.t('user.email')}"
            .value="${this.email || ''}"
            .errorText="${this.emailErrorMessage || ''}">
          </md-outlined-text-field>

          ${this.needPassword
            ? html`
                <div class="linkAccounts">
                  ${this.t('user.existsLinkAccountInfo')}
                </div>
                <md-outlined-text-field
                  id="password"
                  type="password"
                  .label="${this.t('user.password')}"
                  .value="${this.password || ''}"
                  required autocomplete="current-password"
                  @keydown=${this._onEnter}
                  @input=${() => { this.passwordErrorMessage = undefined; }}
                  ?disabled=${this.saving}
                  ?error=${!!this.passwordErrorMessage}
                  .errorText="${this.passwordErrorMessage || ''}">
                </md-outlined-text-field>
              `
            : nothing}
          </div>
          <div class="buttons" slot="actions">
            <md-text-button @click=${this._logout} ?hidden=${this.onlyConfirmingEmail}
              ?disabled=${this.saving}>${this.t('user.logout')}</md-text-button>
            <md-text-button @click=${this._forgotPassword} ?hidden=${!this.needPassword}
              ?disabled=${this.saving}>${this.t('user.newPassword')}</md-text-button>
            <md-text-button @click=${this._notNow} ?hidden=${this.onlyConfirmingEmail}
              ?disabled=${this.saving}>${this.t('later')}</md-text-button>
            <md-text-button id="sendButton" ?disabled=${this.saving}
              @click=${this._validateAndSend}>${this.submitButtonLabel}</md-text-button>
          </div>
        </md-dialog>
      </div>
    `;
  }

  get submitButtonLabel() {
    if (!this.linkAccountText) {
      if (this.onlyConfirmingEmail) {
        return this.t('confirm');
      } else {
        return this.t('user.setEmail');
      }
    } else {
      return this.t('user.linkAccount');
    }
  }

  _onEnter(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      this._validateAndSend();
    }
  }

  _notNow() {
    window.appGlobals.activity('cancel', 'setEmail');
    (this.$$('#dialog') as Dialog).close();
  }

  _logout() {
    window.appGlobals.activity('logout', 'setEmail');
    window.appUser.logout();
  }

  _forgotPassword() {
    window.appGlobals.activity('open', 'forgotPasswordFromSetEmail');
    this.fireGlobal('yp-forgot-password', { email: this.credentials.email });
  }

  override connectedCallback() {
    super.connectedCallback();
    this.heading = this.t('user.setEmail');
  }

  get credentials() {
    const email = this.$$('#email') as TextField;
    const password = this.$$('#password') as TextField;

    return {
      email: email.value,
      password: password ? password.value : undefined,
    };
  }

  private resetLink() {
    this.generation++;
    this.saving = false;
    this.needPassword = false;
    this.linkAccountText = false;
    this.heading = this.t('user.setEmail');
    this.password = undefined;
    this.emailErrorMessage = undefined;
    this.passwordErrorMessage = undefined;
  }

  async _validateAndSend() {
    if (this.saving) return false;
    const email = this.$$('#email') as TextField;
    const password = this.$$('#password') as TextField | null;
    if (!email.reportValidity() || (this.needPassword && !password?.reportValidity())) return false;
    const generation = this.generation;
    const credentials = this.credentials;
    this.saving = true;
    this.emailErrorMessage = this.passwordErrorMessage = undefined;
    try {
      if (this.needPassword) {
        window.appGlobals.activity('confirm', 'linkAccountsAjax');
        const response = await window.serverApi.linkAccounts(credentials) as YpLinkAccountResponse | null;
        if (generation !== this.generation) return false;
        if (!response?.accountLinked) {
          this.passwordErrorMessage = this.t(response ? 'user.loginNotAuthorized' : 'submissionFailed');
          return false;
        }
        window.appGlobals.notifyUserViaToast(this.t('userHaveLinkedAccounts') + ' ' + response.email);
        window.appUser.checkLogin();
      } else {
        window.appGlobals.activity('confirm', 'setEmail');
        if (this.originalConfirmationEmail !== credentials.email) {
          const response = await window.serverApi.setEmail({ email: credentials.email }) as YpSetEmailResponse | null;
          if (generation !== this.generation) return false;
          if (response?.alreadyRegistered) {
            this.needPassword = this.linkAccountText = true;
            this.heading = this.t('user.linkAccount');
            this.saving = false;
            await this.updateComplete;
            (this.$$('#password') as TextField | null)?.focus();
            return false;
          }
          if (!response?.email) {
            this.emailErrorMessage = this.t('submissionFailed');
            return false;
          }
        }
        window.appGlobals.notifyUserViaToast(this.t('userHaveSetEmail') + ' ' + credentials.email);
      }
      this.close();
      return true;
    } catch {
      if (generation === this.generation) this.emailErrorMessage = this.t('submissionFailed');
      return false;
    } finally {
      if (generation === this.generation) this.saving = false;
    }
  }

  open(onlyConfirming: boolean, email: string) {
    this.resetLink();
    this.onlyConfirmingEmail = onlyConfirming;
    this.originalConfirmationEmail = this.email = email || '';
    // The user may have edited the field directly since the last opening.
    (this.$$('#email') as TextField).value = this.email;
    (this.$$('#dialog') as Dialog).show();
    if (this.onlyConfirmingEmail) {
      window.serverApi.confirmEmailShown();
    }
  }

  close() {
    (this.$$('#dialog') as Dialog).close();
  }
}
