import { html, css, nothing } from "lit";
import { customElement } from "lit/decorators.js";

import { YpCollectionHeader } from "./yp-collection-header.js";
import { ifDefined } from "lit/directives/if-defined.js";

@customElement("yp-domain-header")
export class YpDomainHeader extends YpCollectionHeader {
  static override get styles() {
    return [
      super.styles,
      css`
        .nameAndActions { margin-block: 1rem 0.625rem; }
        .topContainer { margin-top: 0.5rem; }
        .collectionDescriptionimageCard:has(*) { margin-top: 1rem; }
      `,
    ];
  }

  override render() {
    return html`
      ${this.collection
        ? html`
            <div class="layout vertical">
              <div class="layout vertical topContainer">
                <div class="allContent">
                  <div
                    is-video="${ifDefined(this.collectionVideoURL)}"
                    id="cardImage"
                    class="collectionDescriptionimageCard top-card"
                  >
                    ${this.renderMediaContent()}
                  </div>
                  <div class="layout horizontal nameAndActions">
                    ${this.renderName()}
                    <div class="flex"></div>
                    ${this.hasCollectionAccess ? this.renderMenu() : nothing}
                  </div>
                  <div class="layout horizontal ${!this.wide ? "wrap" : ""}">
                    <div id="card" class="layout vertical">
                      <div class="descriptionContainer">
                        ${this.renderDescription()} ${this.renderStats()}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              ${this.renderFooter()}
            </div>
          `
        : html``}
    `;
  }
}
