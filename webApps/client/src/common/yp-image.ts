/**
@license
Copyright (c) 2016 The Polymer Community Authors. All rights reserved.
Copyright (c) 2020 Citizens Foundation Iceland / Citizens Foundation USA LitElement Port. All rights reserved.
This code may only be used under the BSD style license found at http://polymer.github.io/LICENSE.txt
The complete set of authors may be found at http://polymer.github.io/AUTHORS.txt
The complete set of contributors may be found at http://polymer.github.io/CONTRIBUTORS.txt
Code distributed by Google as part of the polymer community is also
subject to an additional IP rights grant found at http://polymer.github.io/PATENTS.txt
*/

import { LitElement, css, html } from "lit";
import { property, customElement } from "lit/decorators.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { sourceColorFromImage } from "./getThemeFromImage.js";
import { keyed } from "lit/directives/keyed.js";
import { styleMap } from "lit/directives/style-map.js";
/**
`yp-image` is an element for displaying an image that provides useful sizing and
preloading options not found on the standard `<img>` tag.

The `sizing` option allows the image to be either cropped (`cover`) or
letterboxed (`contain`) to fill a fixed user-size placed on the element.

The `preload` option prevents the browser from rendering the image until the
image is fully loaded.  In the interim, either the element's CSS `background-color`
can be be used as the placeholder, or the `placeholder` property can be
set to a URL (preferably a data-URI, for instant rendering) for an
placeholder image.

The `fade` option (only valid when `preload` is set) will cause the placeholder
image/color to be faded out once the image is rendered.

Examples:

  Basically identical to `<img src="...">` tag:

    <yp-image src="http://lorempixel.com/400/400"></yp-image>

  Will letterbox the image to fit:

    <yp-image style="width:400px; height:400px;" sizing="contain"
      src="http://lorempixel.com/600/400"></yp-image>

  Will crop the image to fit:

    <yp-image style="width:400px; height:400px;" sizing="cover"
      src="http://lorempixel.com/600/400"></yp-image>

  Will show light-gray background until the image loads:

    <yp-image style="width:400px; height:400px; background-color: lightgray;"
      sizing="cover" preload src="http://lorempixel.com/600/400"></yp-image>

  Will show a base-64 encoded placeholder image until the image loads:

    <yp-image style="width:400px; height:400px;" placeholder="data:image/gif;base64,..."
      sizing="cover" preload src="http://lorempixel.com/600/400"></yp-image>

  Will fade the light-gray background out once the image is loaded:

    <yp-image style="width:400px; height:400px; background-color: lightgray;"
      sizing="cover" preload fade src="http://lorempixel.com/600/400"></yp-image>

Custom property | Description | Default
----------------|-------------|----------
`--yp-image-placeholder` | Mixin applied to #placeholder | `{}`
`--yp-image-width` | Sets the width of the wrapped image | `auto`
`--yp-image-height` | Sets the height of the wrapped image | `auto`
*/

@customElement("yp-image")
export class YpImage extends LitElement {
  /**
   * The URL of an image.
   */
  @property({ type: String })
  src: string | undefined = "";

  /**
   * A short text alternative for the image.
   */
  @property({ type: String })
  alt: string | undefined = undefined;

  /**
   * CORS enabled images support:
   * https://developer.mozilla.org/en-US/docs/Web/HTML/CORS_enabled_image
   */
  @property({ type: String })
  crossorigin?: "anonymous" | "use-credentials";

  /**
   * When true, the image is prevented from loading and any placeholder is
   * shown.  This may be useful when a binding to the src property is known to
   * be invalid, to prevent 404 requests.
   */
  @property({ type: Boolean })
  preventLoad = false;

  /**
   * Sets a sizing option for the image.  Valid values are `contain` (full
   * aspect ratio of the image is contained within the element and
   * letterboxed) or `cover` (image is cropped in order to fully cover the
   * bounds of the element), or `null` (default: image takes natural size).
   */
  @property({ type: String, reflect: true })
  sizing: string | undefined = undefined;

  /**
   * When a sizing option is used (`cover` or `contain`), this determines
   * how the image is aligned within the element bounds.
   */
  @property({ type: String })
  position = "center";

  /**
   * When `true`, any change to the `src` property will cause the
   * `placeholder` image to be shown until the new image has loaded.
   */
  @property({ type: Boolean })
  preload = false;

  /**
   * This image will be used as a background/placeholder until the src image
   * has loaded.  Use of a data-URI for placeholder is encouraged for instant
   * rendering.
   */
  @property({ type: String })
  placeholder: string | undefined = undefined;

  /**
   * When `preload` is true, setting `fade` to true will cause the image to
   * fade into place.
   */
  @property({ type: Boolean })
  fade = false;

  /**
   * Read-only value that is true when the image is loaded.
   */
  @property({ type: Boolean })
  loaded = false;

  /**
   * Read-only value that tracks the loading state of the image when the
   * `preload` option is used.
   */
  @property({ type: Boolean })
  loading = false;

  /**
   * Read-only value that indicates that the last set `src` failed to load.
   */
  @property({ type: Boolean })
  error = false;

  /**
   * Can be used to set the width of image (e.g. via binding); size may also
   * be set via CSS.
   */
  @property({ type: String })
  width: string | undefined = undefined;

  /**
   * Can be used to set the height of image (e.g. via binding); size may also
   * be set via CSS.
   * @type number
   * @default null
   */
  @property({ type: String })
  height: string | undefined = undefined;

  _resolvedSrc: string | undefined = undefined;

  static override get styles() {
    return css`
      :host {
        display: inline-block;
        overflow: hidden;
        position: relative;
      }

      #img {
        display: block;
        width: var(--yp-image-width, auto);
        height: var(--yp-image-height, auto);
      }

      :host([sizing]) #img, #placeholder {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
      }

      #img[hidden], #placeholder[hidden] {
        display: none;
      }

      #placeholder {
        pointer-events: none;
        background-color: inherit;
        background-repeat: no-repeat;
      }

      #placeholder.faded-out {
        opacity: 0;
      }

      @media (prefers-reduced-motion: no-preference) {
        #placeholder.faded-out { transition: opacity 0.5s linear; }
      }
    `;
  }

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    if (changes.has("src") || changes.has("preventLoad") || changes.has("crossorigin")) {
      const source = this.preventLoad || !this.src ? undefined : this._resolveSrc(this.src);
      if (source !== this._resolvedSrc || changes.has("crossorigin")) {
        this._resolvedSrc = source;
        this.loading = !!source;
        this.loaded = this.error = false;
      }
    }
  }

  override render() {
    // A single native image supports both intrinsic and cropped layouts.
    // Key it by request so late load/error events cannot update a reused row.
    const key = [this.crossorigin, this._resolvedSrc].join(":");
    return html`
      ${keyed(key, html`<img
        id="img"
        alt=${this.alt ?? ""}
        ?hidden=${!this._resolvedSrc || this.error}
        decoding="async"
        crossorigin=${ifDefined(this.crossorigin)}
        style=${styleMap({ objectFit: this.sizing, objectPosition: this.position })}
        @load=${this._imgOnLoad}
        @error=${this._imgOnError}
        src=${ifDefined(this._resolvedSrc)}
      >`)}
      <div
        id="placeholder"
        ?hidden=${this.computePlaceholderHidden}
        class=${this._computePlaceholderClassName()}
        style=${styleMap({
          backgroundImage: this.preload && this.placeholder ? `url(${JSON.stringify(this.placeholder)})` : undefined,
          backgroundSize: this.sizing,
          backgroundPosition: this.position,
        })}
      ></div>
    `;
  }

  $$(id: string): HTMLElement | null {
    return this.shadowRoot?.querySelector(id) ?? null;
  }

  static async getThemeColorsFromImage(img: HTMLImageElement) {
    return sourceColorFromImage(img);
  }

  _imgOnLoad(event: Event) {
    if (event.currentTarget !== this.$$("#img") || !this._resolvedSrc || this.preventLoad) return;
    this.loading = false;
    this.loaded = true;
    this.error = false;
  }

  _imgOnError(event: Event) {
    if (event.currentTarget !== this.$$("#img") || !this._resolvedSrc || this.preventLoad) return;
    this.loading = this.loaded = false;
    this.error = true;
  }

  get computePlaceholderHidden(): boolean {
    return !this.preload || (!this.fade && this.loaded);
  }

  _computePlaceholderClassName() {
    return this.preload && this.fade && this.loaded ? "faded-out" : "";
  }

  _resolveSrc(testSrc: string) {
    return this.resolveUrl(testSrc, document.baseURI);
  }

  resolveUrl(url: string, baseURI: string) {
    try {
      return url ? new URL(url, baseURI || document.baseURI).href : undefined;
    } catch {
      return undefined;
    }
  }

  private dimension(value?: string) {
    if (!value) return "";
    return /^\d+(?:\.\d+)?$/.test(value) ? value + "px" : value;
  }

  override updated(changes: Map<PropertyKey, unknown>) {
    super.updated(changes);
    if (changes.has("width")) this.style.width = this.dimension(this.width);
    if (changes.has("height")) this.style.height = this.dimension(this.height);
    if (changes.has("loaded") && this.loaded) {
      this.dispatchEvent(new CustomEvent("loaded", { detail: { imageYp: this } }));
    }
  }
}
