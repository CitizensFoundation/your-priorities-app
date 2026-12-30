import { html, css, nothing } from 'lit';
import { property, customElement } from 'lit/decorators.js';
import { YpBaseElement } from '../common/yp-base-element.js';
import { YpNavHelpers } from '../common/YpNavHelpers.js';
import '../yp-magic-text/yp-magic-text.js';

@customElement('ac-activity-post-status-update')
export class AcActivityPostStatusUpdate extends YpBaseElement {
  @property({ type: Object })
  activity!: AcActivityData;

  static override get styles() {
    return [
      super.styles,
      css`
        .statusChange {
          padding-left: 32px;
          padding-right: 32px;
          margin-bottom: 64px;
          font-size: 16px;
          overflow-y: auto;
          max-height: 360px;
        }

        .postName {
          padding-left: 32px;
          padding-right: 32px;
          font-weight: bold;
          font-size: 19px;
          margin-bottom: 8px;
          cursor: pointer;
        }

        a.postName {
          color: inherit;
          display: block;
          text-decoration: none;
        }

        .groupName {
          padding-left: 32px;
          padding: 16px;
          font-size: 14px;
          padding-bottom: 8px;
        }
      `,
    ];
  }

  override render() {
    if (!this.activity?.Post || !this.activity.PostStatusChange) return nothing;
    return html`
      <div class="layout vertical">
        <div class="groupName">
          ${this.activity.Group?.name ?? this.activity.Post.Group?.name}
        </div>
        <a
          href="${this.postUrl}"
          class="postName"
          @click="${this._goToPost}"
        >
          <yp-magic-text
            textOnly
            textType="postName"
            .contentLanguage="${this.activity.Post!.language}"
            .content="${this.activity.Post!.name}"
            .contentId="${this.activity.Post!.id}">
          </yp-magic-text>
        </a>
        <yp-magic-text
          id="statusChange"
          class="statusChange"
          .extraId="${this.activity.Post!.id}"
          textType="statusChangeContent"
          .contentLanguage="${this.activity.PostStatusChange!.language}"
          simpleFormat
          .content="${this.statusContent}"
          .contentId="${this.activity.PostStatusChange!.id}">
        </yp-magic-text>
      </div>
    `;
  }

  get postUrl() {
    return this.activity?.Post
      ? YpNavHelpers.withForAgentBundle(`/post/${this.activity.Post.id}`)
      : "#";
  }

  _goToPost(event?: Event) {
    if (this.activity.Post && this.shouldHandleAnchorClick(event)) {
      YpNavHelpers.goToPost(this.activity.Post.id, undefined, this.activity);
    }
  }

  get statusContent() {
    if (
      this.activity &&
      this.activity.PostStatusChange &&
      this.activity.PostStatusChange.content
    ) {
      return this.activity.PostStatusChange.content;
    } else {
      return undefined;
    }
  }
}
