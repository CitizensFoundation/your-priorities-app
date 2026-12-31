import { html, css, nothing } from "lit";
import { property, customElement, query } from "lit/decorators.js";

import "@material/web/textfield/outlined-text-field.js";
import "@material/web/button/filled-button.js";
import type { MdFilledButton } from "@material/web/button/filled-button.js";

import "../common/yp-image.js";
import "../yp-user/yp-user-info.js";

import { YpBaseElementWithLogin } from "../common/yp-base-element-with-login.js";
import type { TextField } from "@material/web/textfield/internal/text-field.js";

@customElement("yp-point-comment-edit")
export class YpPointCommentEdit extends YpBaseElementWithLogin {
  @property({ type: Object })
  comment: YpPointData | undefined;

  @property({ type: Object })
  point: YpPointData | undefined;

  @property({ type: Object })
  image: YpImageData | undefined;

  @query("#submitButton") private submitButton?: MdFilledButton;
  private draftKey?: string;

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          width: 100%;
          margin-top: 6px;
          margin-bottom: 64px;
        }

        md-outlined-text-field {
          width: 100%;
        }

        md-filled-button {
          margin-top: 16px;
          margin-bottom: 16px;
        }

        .userImage {
          padding-left: 16px;
          padding-right: 16px;
          margin-bottom: 8px;
        }

        @media (max-width: 840px) {
          :host {
            width: 100%;
          }

          md-outlined-text-field {
            width: 90%;
          }

          .userImage {
            padding-top: 8px;
            padding-right: 16px;
            padding-left: 0;
          }
        }

        [hidden] {
          display: none !important;
        }
      `,
    ];
  }

  override render() {
    return this.comment
      ? html`
          <div
            class="layout vertical center-center"
            ?hidden="${!this.loggedInUser}"
          >
            <yp-user-image
              hidden
              class="userImage"
              .user="${this.loggedInUser}"
            ></yp-user-image>
            <md-outlined-text-field
                type="textarea"
                id="pointComment"
                minlength="15"
                name="pointComment"
                .value="${this.comment.content}"
                .label="${this.t("point.addComment")}"
                rows="4"
                @input=${this._input}
                maxlength="500"
                aria-label="${this.t("point.addComment")}"
              >
              </md-outlined-text-field>
              <div class="layout horizontal">
                <md-filled-button
                  id="submitButton"
                  @click="${this._sendComment}"
                  >${this.t("point.postComment")}</md-filled-button
                >
              </div>
          </div>
        `
      : nothing;
  }

  override updated(
    changedProperties: Map<string | number | symbol, unknown>
  ): void {
    super.updated(changedProperties);

    //TODO: See what this is about and fix the iron-resize if needed
    if (changedProperties.has("comment") && this.comment) {
      if (this.comment.value && this.comment.value % 7 === 2) {
        this.fire("iron-resize");
      }
    }
  }

  get newPointComment() {
    return (this.$$("#pointComment") as TextField).value;
  }

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    const key = [this.loggedInUser?.id, this.point?.id, this.image?.id].join("/");
    if (this.draftKey !== key) {
      this.draftKey = key;
      this._reset();
    }
  }

  private _input() {
    if (this.comment) this.comment.content = this.newPointComment;
  }

  _reset() {
    if (this.submitButton) this.submitButton.disabled = false;
    this.comment = { content: "" } as YpPointData;
    const field = this.$$("#pointComment") as TextField | null;
    if (field) field.value = "";
  }

  async _sendComment() {
    const button = this.submitButton;
    if (!button || button.disabled || !this.comment) return;
    const content = this.newPointComment;
    if (!content.trim()) {
      this.fire("yp-error", this.t("point.commentToShort"));
      return;
    }
    const id = (this.point ?? this.image)?.id;
    if (!id || !navigator.onLine) {
      this.reportWriteFailure();
      return;
    }
    const type = this.point ? "points" : "images";
    const draft = this.comment;
    button.disabled = true;
    try {
      const fingerprint = await window.appUser.getBrowserFingerprintData("point");
      if (this.comment !== draft) return;
      const confirmed = await window.serverApi.postComment(type, id, {
        ...fingerprint,
        ...(type === "points" ? { point_id: id } : { image_id: id }),
        comment: { content },
      });
      if (this.comment !== draft) return;
      if (confirmed !== true) {
        this.reportWriteFailure();
        return;
      }
      if (this.newPointComment === content) this._reset();
      this.fire("refresh");
    } catch {
      if (this.comment === draft) this.reportWriteFailure();
    } finally {
      if (this.comment === draft) button.disabled = false;
    }
  }
}
