import "@material/web/button/filled-button.js";
import "@material/web/iconbutton/icon-button.js";
import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import "@material/web/textfield/outlined-text-field.js";

import "@material/web/button/text-button.js";

import "../yp-user/yp-user-image.js";

import "./yp-point-news-story-embed.js";

import { YpBaseElementWithLogin } from "../common/yp-base-element-with-login.js";
import type { TextField } from "@material/web/textfield/internal/text-field.js";

@customElement("yp-point-news-story-edit")
export class YpPointNewsStoryEdit extends YpBaseElementWithLogin {
  @property({ type: Boolean })
  loadingUrlPreview = true;

  @property({ type: Boolean })
  loadingPostStory = false;

  private draftKey?: string;

  @property({ type: String })
  label: string | undefined;

  @property({ type: String })
  addLabel: string | undefined;

  @property({ type: Object })
  point: YpPointData | undefined;

  @property({ type: Number })
  postId: number | undefined;

  @property({ type: Number })
  postGroupId: number | undefined;

  @property({ type: Number })
  groupId: number | undefined;

  @property({ type: Number })
  communityId: number | undefined;

  @property({ type: Number })
  domainId: number | undefined;

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          padding-top: 16px;
        }



        md-outlined-text-field {
          width: 460px;
          margin-top: -8px;
        }

        md-text-button {
          margin-top: 16px;
        }

        .embedData {
          padding-top: 24px;
        }

        #storySubmitButton {
          margin-top: 16px;
        }

        .userImage {
          padding-bottom: 16px;
          padding-right: 16px;
          margin-left: 16px;
        }

        .userImage[rtl] {
          padding-left: 16px;
          padding-right: 4px;
        }

        md-icon-button {
          margin-top: 16px;
          padding-bottom: 0;
        }

        md-icon-button::shadow #icon {
          width: 36px;
          height: 36px;
        }

        .container {
          margin-bottom: 32px;
        }

        @media (max-width: 420px) {
          md-outlined-text-field {
            width: 270px;
          }



          .embedData {
            max-width: 270px;
            margin-left: 24px;
          }

          :host {
            margin-top: 16px;
          }
        }

        @media (max-width: 320px) {
          md-outlined-text-field {
            width: 220px;
          }

          .embedData {
            max-width: 220px;
          }
        }
      `,
    ];
  }

  override render() {
    return this.point
      ? html`
          <div class="layout vertical container">
            <div class="layout horizontal">
              <yp-user-image
                class="userImage"
                .user="${this.loggedInUser}"
                ?rtl="${this.rtl}"
              ></yp-user-image>
              <div class="layout vertical">
                <md-outlined-text-field
                  type="textarea"
                  id="pointNewsStory"
                  minlength="15"
                  name="pointNewsStory"
                  .value="${this.point.content}"
                  .label="${this.label || this.t("point.addNewsStory")}"
                  rows="4"
                  @input=${this._input}
                  maxlength="500"
                >
                </md-outlined-text-field>
                <div class="layout horizontal center-center">
                  <md-filled-button
                    id="storySubmitButton"
                    ?disabled=${this.loadingPostStory || this.point.content.trim().length < 3}
                    @click="${this._sendStory}"
                    >${this.addLabel ||
                    this.t("point.postNewsStory")}</md-filled-button
                  >
                </div>
              </div>
            </div>

            <div class="layout horizontal center-center">
              ${this.point.embed_data
                ? html`
                    <div class="embedData layout vertical center-center">
                      <yp-point-news-story-embed
                        .embedData="${this.point.embed_data}"
                      ></yp-point-news-story-embed>
                      <md-icon-button
                        aria-label="${this.t("clearEmbededMedia")}"
                        @click="${this._clearEmbed}"
                      ><md-icon>clear</md-icon></md-icon-button>
                    </div>
                  `
                : html``}
            </div>
          </div>
        `
      : nothing;
  }

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    const key = [this.loggedInUser?.id, this.postId, this.postGroupId,
      this.groupId, this.communityId, this.domainId].join("/");
    if (this.draftKey !== key) {
      this.draftKey = key;
      this._reset();
    }
  }

  get newPointContent() {
    return (this.$$("#pointNewsStory") as TextField).value;
  }

  _reset() {
    this.loadingPostStory = false;
    this.point = { content: "" } as YpPointData;
    const field = this.$$("#pointNewsStory") as TextField | null;
    if (field) field.value = "";
  }

  private get destination() {
    if (this.postId && this.postGroupId) {
      return { url: `/api/groups/${this.postGroupId}/post/news_story`, post_id: this.postId };
    }
    if (this.groupId) return { url: `/api/groups/${this.groupId}/news_story`, group_id: this.groupId };
    if (this.communityId) return { url: `/api/communities/${this.communityId}/news_story`, community_id: this.communityId };
    if (this.domainId) return { url: `/api/domains/${this.domainId}/news_story`, domain_id: this.domainId };
    return undefined;
  }

  async _sendStory() {
    if (this.loadingPostStory || !this.point) return;
    const content = this.newPointContent;
    if (content.trim().length < 3) {
      this.fire("yp-error", this.t("point.commentToShort"));
      return;
    }
    const destination = this.destination;
    if (!destination || !navigator.onLine) {
      this.reportWriteFailure();
      return;
    }
    const { url, ...ids } = destination;
    const draft = this.point;
    const point = { content, embed_data: draft.embed_data };
    this.loadingPostStory = true;
    try {
      const fingerprint = await window.appUser.getBrowserFingerprintData("point");
      if (this.point !== draft) return;
      const result = await window.serverApi.postNewsStory(url, { ...fingerprint, ...ids, point });
      if (this.point !== draft) return;
      const confirmed = ids.group_id != null
        ? Number.isSafeInteger(result?.point_id) && result.point_id > 0 && !result.error && !result.isError
        : result === true;
      if (!confirmed) {
        this.reportWriteFailure();
        return;
      }
      if (this.newPointContent === content) this._reset();
      this.fire("refresh");
    } catch {
      if (this.point === draft) this.reportWriteFailure();
    } finally {
      if (this.point === draft) this.loadingPostStory = false;
    }
  }

  private _input(event: InputEvent) {
    if (!this.point) return;
    this.point.content = this.newPointContent;
    this.requestUpdate();
    if (event.inputType === "insertFromPaste" || event.data === " " || event.inputType === "insertLineBreak") {
      void this._checkForUrl();
    }
  }

  _clearEmbed() {
    this.point!.embed_data = undefined;
    this.requestUpdate();
  }

  async _checkForUrl() {
    if (this.point && !this.point.embed_data && navigator.onLine) {
      const draft = this.point;
      const urlRegex2 =
        /((?:(http|https|Http|Https|rtsp|Rtsp):\/\/(?:(?:[a-zA-Z0-9\$\-\_\.\+\!\*\'\(\)\,\;\?\&\=]|(?:\%[a-fA-F0-9]{2})){1,64}(?:\:(?:[a-zA-Z0-9\$\-\_\.\+\!\*\'\(\)\,\;\?\&\=]|(?:\%[a-fA-F0-9]{2})){1,25})?\@)?)?((?:(?:[a-zA-Z0-9][a-zA-Z0-9\-]{0,64}\.)+(?:(?:aero|arpa|asia|a[cdefgilmnoqrstuwxz])|(?:biz|b[abdefghijmnorstvwyz])|(?:cat|com|coop|c[acdfghiklmnoruvxyz])|d[ejkmoz]|(?:edu|e[cegrstu])|f[ijkmor]|(?:gov|g[abdefghilmnpqrstuwy])|h[kmnrtu]|(?:info|int|i[delmnoqrst])|(?:jobs|j[emop])|k[eghimnrwyz]|l[abcikrstuvy]|(?:mil|mobi|museum|m[acdghklmnopqrstuvwxyz])|(?:name|net|n[acefgilopruz])|(?:org|om)|(?:pro|p[aefghklmnrstwy])|qa|r[eouw]|s[abcdeghijklmnortuvyz]|(?:tel|travel|t[cdfghjklmnoprtvwz])|u[agkmsyz]|v[aceginu]|w[fs]|y[etu]|z[amw]))|(?:(?:25[0-5]|2[0-4][0-9]|[0-1][0-9]{2}|[1-9][0-9]|[1-9])\.(?:25[0-5]|2[0-4][0-9]|[0-1][0-9]{2}|[1-9][0-9]|[1-9]|0)\.(?:25[0-5]|2[0-4][0-9]|[0-1][0-9]{2}|[1-9][0-9]|[1-9]|0)\.(?:25[0-5]|2[0-4][0-9]|[0-1][0-9]{2}|[1-9][0-9]|[0-9])))(?:\:\d{1,5})?)(\/(?:(?:[a-zA-Z0-9\;\/\?\:\@\&\=\#\~\-\.\+\!\*\'\(\)\,\_])|(?:\%[a-fA-F0-9]{2}))*)?(?:\b|$)/gi;
      const urls2 = urlRegex2.exec(this.newPointContent);
      if (urls2 && urls2.length > 0) {
        const previewResponse = (await window.serverApi.pointUrlPreview(
          `url=${urls2[0]}`
        )) as Array<YpEmbedData>;
        if (this.point !== draft || this.loadingPostStory || !draft.content.includes(urls2[0])) return;
        if (previewResponse && previewResponse.length > 0 && previewResponse[0].url && previewResponse[0].title) {
          this.point.embed_data = previewResponse[0];
          this.requestUpdate();
        }
      }
    }
  }
}
