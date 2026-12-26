import { live } from "lit/directives/live.js";
import { repeat } from "lit/directives/repeat.js";
import { html, css, nothing } from "lit";
import { property, customElement, state } from "lit/decorators.js";

import "@material/web/button/filled-button.js";
import "@material/web/icon/icon.js";
import "@material/web/textfield/filled-text-field.js";
import "@material/web/menu/menu.js";
import "@material/web/menu/menu-item.js";

import { YpBaseElement } from "../../common/yp-base-element.js";
import { YpLanguages } from "../../common/languages/ypLanguages.js";
import { MdFilledTextField } from "@material/web/textfield/filled-text-field.js";
import { MdMenuItem } from "@material/web/menu/menu-item.js";

@customElement("yp-language-selector")
export class YpLanguageSelector extends YpBaseElement {
  @property({ type: Boolean })
  refreshLanguages = false;

  @property({ type: Boolean })
  noUserEvents = false;

  @property({ type: String })
  selectedLocale: string | undefined;

  @property({ type: String })
  value = "";

  @property({ type: String })
  autocompleteText = "";

  @property({ type: String })
  name = "";

  @property({ type: Boolean })
  autoTranslateOptionDisabled = false;

  @property({ type: Boolean })
  autoTranslate = false;

  @property({ type: Boolean })
  dropdownVisible = true;

  @property({ type: Boolean })
  hasServerAutoTranslation = false;

  @property({ type: Boolean })
  isOutsideChangeEvent = false;

  override updated(changedProperties: Map<string | number | symbol, unknown>) {
    super.updated(changedProperties);
    if (changedProperties.has("selectedLocale")) {
      this._selectedLocaleChanged(
        this.selectedLocale ? this.selectedLocale : this.language
      );
      this.fire("yp-selected-locale-changed", this.selectedLocale);
    }
  }

  _refreshLanguage() {
    this.refreshLanguages = !this.refreshLanguages;
  }

  static override get styles() {
    return [
      super.styles,
      css`
        .languageField {
          position: relative;
          display: inline-block;
          max-width: 100%;
        }

        md-filled-text-field { width: min(100%, 22rem); }
        md-menu { max-width: min(24rem, calc(100vw - 32px)); }
        [slot="headline"] { text-align: start; white-space: normal; }

        .translateButton,
        .stopTranslateButton {
          padding: 8px;
          margin-top: 24px;
          margin-bottom: 16px;
        }

        .translateText {
          margin-left: 8px;
        }

        .stopIcon {
          margin-left: 8px;
        }
      `,
    ];
  }

  get foundAutoCompleteLanguages() {
    const filter = this.autocompleteText.trim().toLowerCase().replaceAll("_", "-");
    const languages = this.languages;
    if (!filter) return languages;
    return languages.filter(({ name, language }) =>
      name.toLowerCase().includes(filter) || language.toLowerCase().includes(filter));
  }

  @state() private searching = false;

  private get menu() {
    return this.shadowRoot!.querySelector("md-menu")!;
  }

  openMenu() {
    if (this.menu.open) return;
    this.autocompleteText = "";
    this.searching = true;
    this.menu.open = true;
  }

  private filterLanguages(event: Event) {
    this.openMenu();
    this.autocompleteText = (event.target as MdFilledTextField).value;
  }

  private async menuKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "Escape" && this.menu.open) {
      event.preventDefault();
      event.stopPropagation();
      this.menu.close();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    event.preventDefault();
    if (!this.menu.open) {
      this.openMenu();
      await this.updateComplete;
      await this.menu.updateComplete;
    }
    const options = this.menu.querySelectorAll<MdMenuItem>("md-menu-item[data-language]");
    if (!options.length) return;
    const option = options[event.key === "ArrowUp" ? options.length - 1 : 0];
    if (event.key === "Enter" && this.autocompleteText) option.click();
    else option.focus();
  }

  private closeMenu() {
    this.searching = false;
    this.autocompleteText = "";
  }

  _selectLanguage(event: Event) {
    const selected = (event.currentTarget as MdMenuItem).dataset.language;
    if (!selected) return;
    this.selectedLocale = selected;
    if (!this.noUserEvents) {
      try {
        localStorage.setItem("yp-user-locale", selected);
      } catch {
        // Language changes should also work without persistent storage.
      }
    }
    this.menu.close();
  }

  renderMenuItem(item: YpLanguageMenuItem) {
    return html`
      <md-menu-item
        type="option"
        data-language=${item.language}
        ?selected=${this.language?.replaceAll("_", "-") === item.language}
        @click=${this._selectLanguage}
      >
        <div slot="headline" dir="auto">${item.name}</div>
      </md-menu-item>
    `;
  }

  renderAutoComplete() {
    const options = this.foundAutoCompleteLanguages;
    const selected = (this.noUserEvents && this.selectedLocale) || this.language;
    return html`
      <span class="languageField">
        <md-filled-text-field
          id="textfield" type="search" autocomplete="off"
          .label=${this.t("selectLanguage")}
          @click=${this.openMenu}
          @keydown=${this.menuKey}
          @input=${this.filterLanguages}
          .value=${live(this.searching ? this.autocompleteText : YpLanguages.getEnglishName(selected || ""))}
        ></md-filled-text-field>
        <md-menu id="menu" anchor="textfield" role="listbox" default-focus="none"
          aria-label=${this.t("selectLanguage")} @closed=${this.closeMenu}>
          ${repeat(options, item => item.language, item => this.renderMenuItem(item))}
          ${options.length ? nothing : html`<md-menu-item disabled type="option">
            <div slot="headline" role="status">${this.t("noLanguageFound")}</div>
          </md-menu-item>`}
        </md-menu>
      </span>
    `;
  }

  override render() {
    return html`
      <div class="layout vertical">
        ${this.dropdownVisible ? this.renderAutoComplete() : nothing}
        <div ?hidden="${!this.canUseAutoTranslate}">
          <md-filled-button
            style="max-width: 250px;"
            ?hidden="${this.autoTranslate}"
            class="layout horizontal translateButton"
            @click="${this.startTranslation}"
            >${this.t("autoTranslate")}<md-icon slot="icon">translate</md-icon>
          </md-filled-button>
          <md-filled-button
            ?hidden="${!this.autoTranslate}"
            class="layout horizontal stopTranslateButton"
            @click="${this._stopTranslation}"
          >
            ${this.t("stopAutoTranslate")}<md-icon slot="icon" class="stopIcon"
              >do_not_disturb</md-icon
            >
          </md-filled-button>
        </div>
      </div>
    `;
  }

  private permissionRequest = 0;

  override async connectedCallback() {
    super.connectedCallback();
    this.setupBootListener();
    this.addGlobalListener("yp-refresh-language-selection", this._refreshLanguage.bind(this));
    this.addGlobalListener("yp-auto-translate", this._autoTranslateEvent.bind(this));
    if (!this.noUserEvents) {
      const request = ++this.permissionRequest;
      const response = await window.serverApi.hasAutoTranslation() as YpHasAutoTranslationResponse | null;
      if (this.isConnected && request === this.permissionRequest) {
        this.hasServerAutoTranslation = response?.hasAutoTranslation === true;
      }
    }
  }

  _autoTranslateEvent(event: CustomEvent) {
    this.autoTranslate = event.detail;
  }

  _stopTranslation() {
    window.appGlobals.stopTranslation();
    this.autoTranslate = false;
    this.fire("yp-language-name", YpLanguages.getEnglishName(this.language));
    window.appGlobals.activity("click", "stopTranslation", this.language);
    sessionStorage.setItem("dontPromptForAutoTranslation", "true");
  }

  startTranslation() {
    if (this.canUseAutoTranslate) {
      window.appGlobals.startTranslation();
      this.autoTranslate = true;
      this.fire("yp-language-name", YpLanguages.getEnglishName(this.language));
    }
    window.appGlobals.activity("click", "startTranslation", this.language);
  }

  get canUseAutoTranslate() {
    if (
      !this.autoTranslateOptionDisabled &&
      this.language &&
      this.hasServerAutoTranslation &&
      !this.noUserEvents
    ) {
      return this.hasLlm===true || !(YpLanguages.isoCodesNotInGoogleTranslate.indexOf(this.language) > -1);
    } else {
      return false;
    }
  }

  get languages(): YpLanguageMenuItem[] {
    const preferred = window.appGlobals.highlightedLanguages || "en,is,fr,de,es,ar";
    const highlighted = new Set(preferred.split(",").map(item =>
      item.trim().replaceAll("_", "-").toLowerCase()));
    const top: YpLanguageMenuItem[] = [];
    const rest: YpLanguageMenuItem[] = [];
    for (const { code, nativeName, englishName } of YpLanguages.allLanguages) {
      const target = highlighted.has(code.replaceAll("_", "-").toLowerCase()) ? top : rest;
      target.push({ language: code, name: nativeName === englishName ? englishName : nativeName + " (" + englishName + ")" });
    }
    return top.concat(rest.sort((a, b) => a.name.localeCompare(b.name)));
  }

  _selectedLocaleChanged(oldLocale: string) {
    if (this.selectedLocale) {
      this.value = this.selectedLocale;
      if (oldLocale) {
        this.fire("changed", this.value);
      }
      if (!this.noUserEvents && oldLocale) {
        if (!this.canUseAutoTranslate && this.autoTranslate) {
          this._stopTranslation();
        }
        this.fire(
          "yp-language-name",
          YpLanguages.getEnglishName(this.language)
        );
        window.appGlobals.changeLocaleIfNeeded(this.selectedLocale, true);

        if (window.appUser && window.appUser.user) {
          window.appUser.setLocale(this.selectedLocale);
        }
        window.appGlobals.activity(
          "click",
          "changeLanguage",
          this.selectedLocale
        );
      }
    }
    this.isOutsideChangeEvent = false;
  }
}
