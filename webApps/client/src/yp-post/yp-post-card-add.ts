import { html, css, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { YpBaseElement } from '../common/yp-base-element.js';

import '../yp-magic-text/yp-magic-text.js';
import '@material/web/button/filled-button.js';
import '@material/web/icon/icon.js';

@customElement('yp-post-card-add')
export class YpPostCardAdd extends YpBaseElement {
  @property({ type: Boolean })
  disableNewPosts = false;

  @property({ type: Object })
  group: YpGroupData | undefined;

  @property({ type: Number })
  index: number | undefined;

  @state()
  private addNewText = '';

  @state()
  private closedText = '';

  static override get styles() {
    return [super.styles, css`
      :host { display: block; min-width: 0; }
      .createFab {
        --md-filled-button-container-height: auto;
        --md-filled-button-container-shape: var(--yp-corner, 1rem);
        --md-filled-button-label-text-size: 1.0625rem;
        --md-filled-button-label-text-line-height: 1.5;
        --md-filled-button-icon-size: 1.375rem;
        max-width: 100%;
        min-height: 3rem;
        margin-block-start: 0.5rem;
        white-space: normal;
        overflow-wrap: anywhere;
      }
      .label { padding-block: 0.6875rem; overflow-wrap: anywhere; }
      .createFab[has-static-theme] {
        --md-filled-button-container-color: var(--md-sys-color-primary-container);
        --md-filled-button-label-text-color: var(--md-sys-color-on-primary-container);
        --md-filled-button-icon-color: var(--md-sys-color-on-primary-container);
      }
      @media (max-width: 960px) {
        .createFab { width: 100%; }
      }
    `];
  }

  override willUpdate(changes: Map<PropertyKey, unknown>) {
    if (changes.has("group")) {
      this.addNewText = this.group?.configuration?.alternativeTextForNewIdeaButton || "";
      this.closedText = this.group?.configuration?.alternativeTextForNewIdeaButtonClosed || "";
    }
  }

  override render() {
    if (!this.group || this.group.configuration.hideNewPost) return nothing;
    const label = this.disableNewPosts
      ? this.closedText || this.t("closedForNewPosts")
      : this.addNewText || this.t("post.add_new");
    return html`
      <md-filled-button class="createFab"
        ?disabled=${this.disableNewPosts}
        ?has-static-theme=${this.hasStaticTheme}
        @click=${this._newPost}>
        <md-icon slot="icon">lightbulb_outline</md-icon>
        <span class="label">${label}</span>
      </md-filled-button>
      ${this._renderHiddenMagicTexts()}
    `;
  }

  _renderHiddenMagicTexts() {
    return html`
      <yp-magic-text
        id="addNewTextId"
        hidden
        .contentId="${this.group?.id}"
        .extraId="${this.index}"
        textOnly
        .content="${this.group?.configuration?.alternativeTextForNewIdeaButton}"
        .contentLanguage="${this.group?.language}"
        @new-translation="${this._handleAddNewTextTranslation}"
        textType="alternativeTextForNewIdeaButton"
      ></yp-magic-text>
      <yp-magic-text
        id="closedTextId"
        hidden
        .contentId="${this.group?.id}"
        .extraId="${this.index}"
        textOnly
        .content="${this.group?.configuration?.alternativeTextForNewIdeaButtonClosed}"
        .contentLanguage="${this.group?.language}"
        @new-translation="${this._handleClosedTextTranslation}"
        textType="alternativeTextForNewIdeaButtonClosed"
      ></yp-magic-text>
    `;
  }

  _handleAddNewTextTranslation(e: CustomEvent) {
    this.addNewText = e.detail.translation;
  }

  _handleClosedTextTranslation(e: CustomEvent) {
    this.closedText = e.detail.translation;
  }

  _newPost() {
    if (!this.disableNewPosts) {
      this.fire('new-post');
    }
  }
}
