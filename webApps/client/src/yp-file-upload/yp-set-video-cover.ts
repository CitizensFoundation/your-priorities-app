import { html, css, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import '@material/web/textfield/outlined-text-field.js';
import '@material/web/progress/linear-progress.js';
import '@material/web/icon/icon.js';
import '@material/web/iconbutton/outlined-icon-button.js';

import '@material/web/radio/radio.js';
import { MdRadio } from '@material/web/radio/radio.js';

//import '../yp-post/yp-posts-list.js';
import '../common/yp-emoji-selector.js';
//import '../yp-post/yp-post-card-add.js';

import { YpBaseElement } from '../common/yp-base-element.js';

@customElement('yp-set-video-cover')
export class YpSetVideoCover extends YpBaseElement {
  @property({ type: Number })
  videoId!: number;

  @property({ type: String })
  previewVideoUrl: string | undefined;

  @property({ type: Array })
  videoImages: Array<string> | undefined;

  @property({ type: Number })
  selectedVideoCoverIndex = 0;

  @property({ type: Boolean })
  useMainPhotoForVideoCover = false;

  @property({ type: Boolean })
  noDefaultCoverImage = false;

  @property({ type: Boolean, reflect: true })
  expanded = false;

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
        }

        :host([expanded]) {
          width: 100%;
        }

        .previewFrame {
          max-height: 50px;
          max-width: 89px;
          height: 50px;
          width: 89px;
          cursor: pointer;
        }

        .previewFrameButton {
          appearance: none;
          background: transparent;
          border: 0;
          margin: 0;
          padding: 0;
        }

        :host([expanded]) .previewFrame {
          max-height: 100%;
          max-width: 100%;
          height: auto;
          width: 100%;
        }

        .videoPreviewContainer {
          background-color:var(--md-sys-color-surface);
        }

        .videoImages {
          overflow-x: auto;
          width: 200px;
          max-height: 50px;
          height: 50px;
        }

        :host([expanded]) .videoImages {
          width: 100%;
          max-height: 100%;
          height: auto;
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
          gap: 8px;
        }

        .selectedCover {
          border-top: 2px solid var(--accent-color);
          max-height: 50px;
          max-width: 89px;
          white-space: nowrap;
        }

        :host([expanded]) .selectedCover {
          max-height: 100%;
          max-width: 100%;
          border: 4px solid var(--accent-color);
        }

        .coverImage {
          max-height: 50px;
          max-width: 89px;
          white-space: nowrap;
        }

        :host([expanded]) .coverImage {
          max-height: 100%;
          max-width: 100%;
        }

        .limitInfo {
          margin-top: 0;
          text-align: center;
          font-size: 14px;
        }

        .mainPhotoCheckbox {
          margin-top: 4px;
          margin-bottom: 4px;
        }
      `,
    ];
  }

  override render() {
    return this.videoImages
      ? html`
          <video
            hidden
            controls
            class="previewVideo"
            .url="${this.previewVideoUrl}"></video>
          <div class="layout horizontal videoImages videoPreviewContainer">
            <div style="white-space: nowrap">
              ${this.videoImages.map(
        (image, index) => html`
                  <button
                    type="button"
                    class="previewFrameButton"
                    data-index="${index}"
                    @click="${this._selectVideoCover}"
                    aria-label="Select preview frame ${index + 1}"
                  >
                    <img
                      class="previewFrame ${this._classFromImageIndex(index)}"
                      sizing="cover"
                      alt=""
                      src="${image}" />
                  </button>
                `
      )}

              <div
                class="layout horizontal mainPhotoCheckbox"
                ?hidden="${this.noDefaultCoverImage}">
                <label>${this.t('useMainPhoto')}
                  <md-radio
                    id="useMainPhotoId"
                    @click="${this._selectVideoCoverMainPhoto}"
                    name="useMainPhoto"></md-radio>
              </label>
              </div>
            </div>
          </div>

        `
      : nothing;
  }

  _classFromImageIndex(index: number) {
    if (index == this.selectedVideoCoverIndex) {
      return 'selectedCover';
    } else {
      return 'coverImage';
    }
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);

    if (changedProperties.has('videoId')) {
      this._getVideoMeta();
    }
  }

  async _getVideoMeta() {
    if (this.videoId) {
      const videoId = this.videoId;
      const response = await window.serverApi.getVideoFormatsAndImages(videoId);
      if (this.videoId === videoId && response?.previewVideoUrl && response.videoImages) {
        this.previewVideoUrl = response.previewVideoUrl;
        this.videoImages = response.videoImages;
      }
    } else {
      console.error('_getVideoImages no video id');
    }
  }

  _selectVideoCover(event: Event) {
    const frameIndex = (event.currentTarget as HTMLElement).getAttribute('data-index');
    this.fire('set-cover', frameIndex);
    this.fire('set-default-cover', false);
    window.serverApi.setVideoCover(this.videoId, { frameIndex: frameIndex });

  }

  _selectVideoCoverMainPhoto() {
    setTimeout(() => {
      if ((this.$$('#useMainPhotoId') as MdRadio).checked) {
        window.serverApi.setVideoCover(this.videoId, { frameIndex: -2 });
        this.fire('set-default-cover', true);
      } else {
        this.fire('set-default-cover', false);
      }
    });
  }
}
