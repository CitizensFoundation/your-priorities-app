import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";
import { YpCollectionHeader } from "./yp-collection-header.js";
import { YpGroupType } from "./ypGroupType.js";

@customElement("yp-group-header")
export class YpGroupHeader extends YpCollectionHeader {
  @property({ type: Object })
  override collection: YpGroupData | undefined;

  @property({ type: Boolean, reflect: true }) compact = false;

  static override get styles() {
    return [
      super.styles,
      css`
        :host { margin: 0; min-width: 0; }
        .intro {
          display: grid;
          align-items: center;
          grid-template-columns: minmax(0, 1fr) auto;
          grid-template-areas: "copy create";
          column-gap: 2rem;
          margin-inline: var(--yp-page-inset, 1rem);
          padding-block: 1.75rem 1rem;
        }
        .intro[has-media] {
          grid-template-areas: "copy media" "create media";
          grid-template-columns: minmax(0, 1fr) minmax(0, 44%);
        }
        .summary { grid-area: copy; min-width: 0; overflow-wrap: anywhere; }
        slot { display: block; grid-area: create; min-width: 0; max-width: 22rem; }
        .media { grid-area: media; min-width: 0; }
        .media .image, .media video {
          width: 100%;
          height: auto;
          aspect-ratio: 16 / 9;
          object-fit: cover;
          border-radius: var(--yp-corner, 1rem);
          overflow: hidden;
        }
        .media #welcomeHTML { width: 100%; max-width: 100%; }
        .groupType {
          font-size: 0.75rem;
          font-weight: 600;
          line-height: 1.5;
          letter-spacing: 0.07em;
          color: var(--md-sys-color-on-surface-variant);
          text-transform: uppercase;
        }
        .nameAndActions { margin: 0; align-items: center; gap: 0.5rem; }
        .nameText { min-width: 0; }
        #compactView {
          display: grid;
          place-items: center;
          width: 44px;
          height: 44px;
          flex-shrink: 0;
          border-radius: 50%;
          border: 0;
          color: var(--md-sys-color-on-surface-variant);
          background: transparent;
          cursor: pointer;
        }
        #compactView:is(:hover, :focus-visible) { background: var(--md-sys-color-surface-container-high); }
        #compactView:focus-visible { outline: 3px solid var(--md-sys-color-primary); }
        :host([compact]) .intro { padding-block: 0.875rem 0.25rem; }
        :host([compact]) .groupType { display: none; }
        .collection-name {
          display: block;
          text-align: start;
          font-size: clamp(1.5rem, 3vw, 2.25rem);
          line-height: 1.35;
          padding-block: 0.125rem 0.375rem;
        }
        .description {
          display: block;
          max-width: 64ch;
          width: 100%;
          padding: 0;
          margin: 0 !important;
          font-size: 1.0625rem;
          line-height: 1.55;
          overflow-wrap: anywhere;
        }
        .description[largefont] { font-size: 1.1875rem; }
        .stats { margin: 0.875rem 0 0.25rem; }
        @media (max-width: 960px) {
          .intro, .intro[has-media] {
            grid-template-areas: "media" "copy" "create";
            grid-template-columns: minmax(0, 1fr);
            padding-block: 1rem 0.75rem;
          }
          .media { margin-block-end: 1rem; }
          slot { max-width: none; }
          .description { font-size: 1rem; line-height: 1.5; }
        }
      `,
    ];
  }

  get groupTypeName() {
    return this.t("ideas");
  }

  get isGroupFolder() {
    return this.collection?.configuration.groupType === YpGroupType.Folder ||
      this.collection?.is_group_folder;
  }

  override render() {
    if (!this.collection) return html``;
    const media = this.renderMediaContent();
    const canShowStats = !this.collection.configuration?.hideStatsAndMembership;
    const label = this.t(this.compact ? "showParticipation" : "compactIdeaList");
    return html`
      <div class="intro" ?has-media=${media !== nothing}>
        <div class="summary">
          <div class="groupType" ?hidden=${this.collection.configuration?.hideGroupType} ?is-folder=${this.isGroupFolder}>${this.groupTypeName}</div>
          <div class="layout horizontal nameAndActions">
            ${this.renderName()}
            <div class="flex"></div>
            ${!this.wide && canShowStats && !this.isGroupFolder ? html`
              <button id="compactView" type="button"
                title=${label} aria-label=${label}
                aria-controls="participation" aria-expanded=${this.compact ? "false" : "true"}
                @click=${() => this.fire("yp-toggle-compact-ideas")}>
                <md-icon>${this.compact ? "unfold_more" : "unfold_less"}</md-icon>
              </button>` : nothing}
            ${this.hasCollectionAccess ? this.renderMenu() : nothing}
          </div>
          ${this.renderDescription()}
          ${canShowStats ? html`<div id="participation" ?hidden=${this.compact}>
            ${this.renderStats()}
          </div>` : nothing}
        </div>
        ${media !== nothing ? html`<div class="media">${media}</div>` : nothing}
        <slot name="create"></slot>
      </div>
      ${this.renderFooter()}
    `;
  }
}
