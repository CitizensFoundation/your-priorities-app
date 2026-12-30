import { LitElement, css, html } from "lit";
import { property } from "lit/decorators.js";
import { Layouts } from "../flexbox-literals/classes.js";
import { styles as typescaleStyles } from "@material/web/typography/md-typescale-styles.js";

import "@material/web/icon/icon.js";
import "@material/web/iconbutton/outlined-icon-button.js";

export class YpBaseElement extends LitElement {
  @property({ type: String })
  language = "en";

  @property({ type: Boolean })
  wide = false;

  @property({ type: Boolean })
  rtl = false;

  @property({ type: Boolean })
  hasLlm = false;

  @property({ type: Boolean })
  largeFont = false;

  @property({ type: String })
  themeColor = "#002255";

  @property({ type: Boolean })
  themeDarkMode: boolean | undefined;

  @property({ type: Boolean })
  themeHighContrast: boolean | undefined;

  @property({ type: Boolean })
  hasStaticTheme = false;

  @property({ type: Boolean })
  languageLoaded = false;

  static darkModeLocalStorageKey = "md3-yp-dark-mode";
  static highContrastLocalStorageKey = "md3-yp-high-contrast-mode";

  static override get styles() {
    return [
      Layouts,
      css`
        [hidden] {
          display: none !important;
        }

        .viewLoadStatus {
          display: grid;
          gap: 0.75rem;
          width: min(32rem, calc(100% - 2rem));
          box-sizing: border-box;
          margin: 2rem auto;
          padding: 1rem;
          border-radius: 1rem;
          background: var(--md-sys-color-surface-container);
          color: var(--md-sys-color-on-surface);
          overflow-wrap: anywhere;
        }

        .viewLoadStatus .retryFeature {
          justify-self: start;
        }

        /* Tiny viewport support for md-dialog (e.g. 500% zoom in landscape) */
        @media (max-height: 420px), (max-width: 520px) and (orientation: landscape) {
          md-dialog {
            /* Remove rigid defaults so the dialog can fit in ultra-small viewports */
            max-width: calc(100dvw - 12px);
            max-height: calc(100dvh - 12px);
            min-width: auto;
            min-height: auto;
            margin: 4px;
            /* Slightly tighter typography reduces vertical footprint */
            --md-dialog-headline-size: 16px;
            --md-dialog-supporting-text-size: 14px;
          }

          /* Compress headline/content padding so real content remains visible */
          md-dialog [slot="headline"] {
            padding: 8px 12px 0;
            line-height: 1.2;
          }

          md-dialog [slot="content"] {
            padding: 12px;
          }

          md-dialog [slot="actions"] {
            padding: 8px 12px 12px;
            gap: 8px;
          }

          /* Icons eat vertical space on ultra-small viewports; hide them but keep headline/aria-label intact. */
          md-dialog [slot="icon"] {
            display: none !important;
          }
        }

        /* If the viewport is extremely short, visually hide headline text
           while keeping it in the accessibility tree for screen readers. */
        @media (max-height: 300px) {
          md-dialog [slot="headline"] {
            position: absolute;
            width: 1px;
            height: 1px;
            padding: 0;
            margin: 0;
            overflow: hidden;
            clip: rect(0, 0, 0, 0);
            white-space: nowrap;
            border: 0;
          }
        }

        .lightDarkContainer {
          padding-left: 8px;
          padding-right: 8px;
          font-size: 14px;
          margin-bottom: 16px;
        }

        .themeToggleText {
          margin-top: 8px;
        }
      `,
      typescaleStyles,
    ] as any;
  }

  get isAppleDevice() {
    return /Macintosh|iPhone|iPad/.test(navigator.userAgent);
  }

  private connectionController = new AbortController();

  // A cached Lit view can disconnect and reconnect many times. All listeners
  // installed during one connection share a single lifetime.
  protected get connectionSignal() {
    return this.connectionController.signal;
  }

  installMediaQueryWatcher = (
    mediaQuery: string,
    layoutChangedCallback: (mediaQueryMatches: boolean) => void
  ) => {
    const mql = window.matchMedia(mediaQuery);
    mql.addEventListener("change", event => layoutChangedCallback(event.matches), {
      signal: this.connectionSignal,
    });
    layoutChangedCallback(mql.matches);
  };

  override connectedCallback() {
    if (this.connectionSignal.aborted) this.connectionController = new AbortController();
    super.connectedCallback();

    this.hasLlm = window.appGlobals.hasLlm;

    this.setStaticThemeFromConfig();

    this.addGlobalListener(
      "yp-language-loaded",
      this._languageEvent.bind(this)
    );

    // Virtualized rows can be mounted after the theme event was dispatched.
    if (window.appGlobals.theme.largeFont != null) this.largeFont = window.appGlobals.theme.largeFont;
    this.addGlobalListener("yp-large-font", this._largeFont.bind(this));

    this.addGlobalListener("yp-theme-color", this._changeThemeColor.bind(this));

    this.addGlobalListener("yp-theme-applied", this.setStaticThemeFromConfig.bind(this));

    this.addGlobalListener(
      "yp-theme-dark-mode",
      this._changeThemeDarkMode.bind(this)
    );

    if (
      window.appGlobals &&
      window.appGlobals.i18nTranslation &&
      window.appGlobals.locale
    ) {
      this.language = window.appGlobals.locale;
      this.languageLoaded = true;
      this._setupRtl();
    } else {
      this.language = "";
    }

    this.installMediaQueryWatcher(`(min-width: 900px)`, (matches) => {
      this.wide = matches;
    });

    this.setupThemeSettings();
  }

  setStaticThemeFromConfig() {
    //console.error(`hasStaticTheme is ${window.appGlobals.theme.hasStaticTheme}`);
    this.hasStaticTheme = window.appGlobals.theme.hasStaticTheme;
  }

  hasBooted() {
    this.hasLlm = window.appGlobals.hasLlm;
  }

  setupBootListener() {
    this.addGlobalListener("yp-boot-from-server", this.hasBooted.bind(this));
  }

  async setupThemeSettings() {
    this.themeDarkMode = window.appGlobals.theme.themeDarkMode;
    this.themeHighContrast = window.appGlobals.theme.themeHighContrast;
  }

  override disconnectedCallback() {
    this.connectionController.abort();
    super.disconnectedCallback();
  }

  _changeThemeColor(event: CustomEvent) {
    this.themeColor = event.detail;
  }

  _changeThemeDarkMode(event: CustomEvent) {
    this.themeDarkMode = event.detail;
  }

  override updated(
    changedProperties: Map<string | number | symbol, unknown>
  ): void {
    super.updated(changedProperties);

    if (changedProperties.has("language")) {
      this.languageChanged();
    }
  }

  static get rtlLanguages() {
    return ["fa", "ar", "he", "ur", "ps", "ku", "sd", "dv", "ug", "yi"];
  }

  languageChanged() {
    // Do nothing, override if needed
  }

  get isSafari() {
    const userAgent = navigator.userAgent;

    // Safari detection, ensuring not Chrome or Edge
    return (
      userAgent.includes("Safari") &&
      userAgent.includes("Version") &&
      !userAgent.includes("Chrome") &&
      !userAgent.includes("Edg")
    );
  }

  _setupRtl() {
    this.rtl = YpBaseElement.rtlLanguages.includes(this.language.toLowerCase().split(/[-_]/)[0]);
  }

  scrimDisableAction(event: CustomEvent) {
    event.preventDefault();
    event.stopPropagation();
  }

  _largeFont(event: CustomEvent) {
    this.largeFont = event.detail;
  }

  _languageEvent(event: CustomEvent) {
    this.language = event.detail.language;
    window.appGlobals.locale = event.detail.language;
    this._setupRtl();
    this.languageLoaded = true;
    this.requestUpdate();
  }

  fire(
    eventName: string,
    data: object | string | boolean | number | null = {},
    target: LitElement | Document = this
  ) {
    const event = new CustomEvent(eventName, {
      detail: data,
      bubbles: true,
      composed: true,
    });
    target.dispatchEvent(event);
  }

  fireGlobal(
    eventName: string,
    data: object | string | boolean | number | null = {}
  ) {
    this.fire(eventName, data, document);
  }

  protected reportWriteFailure() {
    this.fireGlobal("yp-open-toast", {
      text: this.t(navigator.onLine ? "submissionFailed" : "youAreOfflineCantSend"),
    });
  }

  addListener(
    name: string,
    callback: Function,
    target: LitElement | Document = this
  ) {
    target.addEventListener(name, callback as EventListener, { signal: this.connectionSignal });
  }

  addGlobalListener(name: string, callback: Function) {
    this.addListener(name, callback, document);
  }

  removeListener(
    name: string,
    callback: Function,
    target: LitElement | Document = this
  ) {
    target.removeEventListener(name, callback as EventListener);
  }

  removeGlobalListener(name: string, callback: Function) {
    this.removeListener(name, callback, document);
  }

  t(...args: Array<string>): string {
    const key = args[0];
    if (window.appGlobals && window.appGlobals.i18nTranslation) {
      let translation = window.appGlobals.i18nTranslation.t(key);
      if (!translation) translation = "";
      return translation;
    } else {
      return key;
    }
  }

  protected activateOnEnterOrSpace(event: KeyboardEvent) {
    if (
      event.key === "Enter" ||
      event.key === " " ||
      event.key === "Spacebar"
    ) {
      event.preventDefault();
      (event.currentTarget as HTMLElement).click();
    }
  }

  protected shouldHandleAnchorClick(event?: Event) {
    if (!event) return true;

    const mouseEvent = event as MouseEvent;
    const isModifiedClick =
      mouseEvent.metaKey ||
      mouseEvent.ctrlKey ||
      mouseEvent.shiftKey ||
      mouseEvent.altKey;
    const isNonPrimaryClick =
      typeof mouseEvent.button === "number" && mouseEvent.button !== 0;

    if (event.defaultPrevented || isModifiedClick || isNonPrimaryClick) {
      return false;
    }

    const currentTarget = event.currentTarget;
    const path = typeof event.composedPath === "function"
      ? event.composedPath()
      : [];
    const currentTargetIndex = currentTarget
      ? path.indexOf(currentTarget)
      : -1;
    const targetsBeforeCurrent =
      currentTargetIndex >= 0 ? path.slice(0, currentTargetIndex) : path;
    const hasNestedInteractiveTarget = targetsBeforeCurrent.some((target) => {
      if (!(target instanceof HTMLElement)) return false;

      const role = target.getAttribute("role");
      return (
        target instanceof HTMLAnchorElement ||
        target instanceof HTMLButtonElement ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement ||
        role === "button" ||
        role === "link" ||
        role === "menuitem" ||
        role === "checkbox" ||
        role === "radio" ||
        role === "switch" ||
        role === "tab"
      );
    });

    if (hasNestedInteractiveTarget) {
      return false;
    }

    event.preventDefault();
    return true;
  }

  $$(id: string): HTMLElement | null {
    return this.shadowRoot ? this.shadowRoot.querySelector(id) : null;
  }

  toggleHighContrast() {
    this.themeHighContrast = !this.themeHighContrast;
    window.appGlobals.theme.themeHighContrast =
      !window.appGlobals.theme.themeHighContrast;
    if (window.appGlobals.theme.themeHighContrast) {
      window.appGlobals.activity("Settings - high contrast mode");
      localStorage.setItem(YpBaseElement.highContrastLocalStorageKey, "true");
    } else {
      window.appGlobals.activity("Settings - non high contrast mode");
      localStorage.removeItem(YpBaseElement.highContrastLocalStorageKey);
    }
    window.appGlobals.theme.themeChanged();
  }

  toggleDarkMode() {
    this.themeDarkMode = !this.themeDarkMode;
    window.appGlobals.theme.themeDarkMode =
      !window.appGlobals.theme.themeDarkMode;
    if (window.appGlobals.theme.themeDarkMode) {
      window.appGlobals.activity("Settings - dark mode");
      localStorage.setItem(YpBaseElement.darkModeLocalStorageKey, "true");
    } else {
      window.appGlobals.activity("Settings - light mode");
      localStorage.removeItem(YpBaseElement.darkModeLocalStorageKey);
    }
    window.appGlobals.theme.themeChanged();
  }

  renderThemeToggle(hideText = false) {
    return html`<div class="layout vertical center-center lightDarkContainer">
        ${!this.themeDarkMode
          ? html`
              <md-outlined-icon-button
                class="darkModeButton"
                @click="${this.toggleDarkMode}"
                aria-label="${this.t("Light/Dark")}"
                ><md-icon>dark_mode</md-icon></md-outlined-icon-button
              >
            `
          : html`
              <md-outlined-icon-button
                class="darkModeButton"
                @click="${this.toggleDarkMode}"
                aria-label="${this.t("Light/Dark")}"
                ><md-icon>light_mode</md-icon></md-outlined-icon-button
              >
            `}
        <div class="themeToggleText" ?hidden="${hideText}">${this.t("Light/Dark")}</div>
      </div>

      <div
        class="layout vertical center-center lightDarkContainer"
        ?hidden="${this.isAppleDevice}"
      >
        ${!this.themeHighContrast
          ? html`
            <md-outlined-icon-button
              class="darkModeButton"
              @click="${this.toggleHighContrast}"
              aria-label="${this.t("Contrast")}"
              ><md-icon>contrast</md-icon></md-outlined-icon-button
            >
          `
          : html`
              <md-outlined-icon-button
                class="darkModeButton"
                @click="${this.toggleHighContrast}"
                aria-label="${this.t("Contrast")}"
                ><md-icon>contrast_rtl_off</md-icon></md-outlined-icon-button
              >
            `}
        <div class="themeToggleText" ?hidden="${hideText}">${this.t("Contrast")}</div>
      </div>`;
  }
}
