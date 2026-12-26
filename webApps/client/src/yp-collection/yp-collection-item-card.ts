import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import { YpBaseElement } from "../common/yp-base-element.js";
import { YpCollectionHelpers } from "../common/YpCollectionHelpers.js";

import "../common/yp-image.js";
import "../yp-magic-text/yp-magic-text.js";
import "./yp-collection-stats.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";
import { YpGroupType } from "./ypGroupType.js";

@customElement("yp-collection-item-card")
export class YpCollectionItemCard extends YpBaseElement {
  @property({ type: Object })
  item: YpCollectionData | undefined;

  @property({ type: String })
  itemType: string | undefined;

  @property({ type: Object })
  collection: YpCollectionData | undefined;

  @property({ type: Object })
  parentCollection: YpCollectionData | undefined;

  @property({ type: Boolean })
  useEvenOddItemLayout = false;

  @property({ type: Boolean, reflect: true })
  grid = false;

  @property({ type: Number })
  index = 0;

  get isEvenIndex() {
    return this.index % 2 === 0;
  }

  static override get styles() {
    return [
      super.styles,
      css`
        :host {
          display: block;
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
          color: var(--md-sys-color-on-surface);
          overflow-wrap: anywhere;
        }

        a {
          display: block;
          text-decoration: none;
          color: inherit;
          padding-block: 1.25rem;
          border-bottom: 1px solid var(--md-sys-color-outline-variant);
          scroll-margin-block-start: 72px;
        }

        a:focus-visible {
          outline: 3px solid var(--md-sys-color-primary);
          outline-offset: -3px;
          border-radius: 0.75rem;
        }
        a:is(:hover, :focus-visible) .collection-name { text-decoration: underline; }

        .collectionCardContent {
          display: flex;
          align-items: flex-start;
          gap: clamp(1rem, 3vw, 2rem);
        }
        .informationText { min-width: 0; flex: 1; }
        .groupType {
          color: var(--md-sys-color-on-surface-variant);
          font-size: 0.75rem;
          font-weight: 600;
          letter-spacing: 0.07em;
          text-transform: uppercase;
          margin-bottom: 0.375rem;
        }

        .collectionNameHeading {
          display: flex;
          gap: 0.5rem;
          margin: 0;
          font-family: var(--md-ref-typeface-brand);
          font-size: 1.375rem;
          line-height: 1.4;
          font-weight: 700;
        }
        .collection-name { min-width: 0; }
        .collectionItemCount { color: var(--md-sys-color-on-surface-variant); font-weight: 500; }
        .description { margin-block-start: 0.5rem; font-size: 1.0625rem; line-height: 1.5; }
        .stats { --yp-stats-align: flex-start; margin-block-start: 0.875rem; }

        .post-image {
          display: block;
          width: 32%;
          flex: none;
          aspect-ratio: 16 / 9;
          overflow: hidden;
          border-radius: var(--yp-corner, 1rem);
        }
        .placeholder {
          display: grid;
          place-items: center;
          width: 48px;
          aspect-ratio: 1;
          border-radius: 50%;
          color: var(--md-sys-color-on-surface-variant);
          background: var(--md-sys-color-surface-container);
          --md-icon-size: 26px;
        }
        :host([archived]) .post-image { filter: grayscale(100%); }
        :host([archived]) .collection-name { color: var(--md-sys-color-on-surface-variant); }

        :host([grid]) .collectionCardContent { flex-direction: column; }
        :host([grid]) .post-image { width: 100%; aspect-ratio: 16 / 9; border-radius: 1rem; }
        :host([grid]) .placeholder { --md-icon-size: 3.5rem; }
        :host([grid]) .informationText { width: 100%; }
        :host([grid]) .collection-name, :host([grid]) .description {
          display: -webkit-box;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
          overflow: hidden;
        }
        :host([grid]) .description { -webkit-line-clamp: 3; }

        @media (max-width: 960px) {
          .collectionCardContent:has(yp-image) { flex-direction: column; }
          yp-image.post-image { width: 100%; order: -1; }
          .informationText { width: 100%; }
          .description { font-size: 1rem; }
          .collectionNameHeading { font-size: 1.25rem; }
        }

        @media (max-width: 360px) {
          .placeholder { width: 36px; --md-icon-size: 22px; }
        }

        [hidden] { display: none !important; }
      `,
    ];
  }

  @property({ type: Boolean, reflect: true })
  archived = false;

  get featured(): boolean {
    return this.item?.status === "featured";
  }

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    if (!changes.has("item")) return;
    this.archived = this.item?.status === "archived";
    if (this.item && (this.item as YpGroupData).Community) {
      this.collection = (this.item as YpGroupData);
      const group = this.collection as YpGroupData;

      if (group.CommunityLink) {
        this.itemType = "groupCommunityLink";
      } else if (group.configuration.dataForVisualizationJson) {
        this.itemType = "groupDataViz";
      } else {
        this.itemType = "group";
      }
    } else if (this.item && (this.item as YpCommunityData).Domain) {
      this.collection = (this.item as YpCommunityData).Domain;
      this.itemType = "community";
    }
  }

  get groupTypeName() {
    if (this.hideGroupTypeInList) {
      return "";
    } else if ((this.item as YpGroupData).configuration.groupType) {
      switch (
        parseInt(
          (this.item as YpGroupData).configuration
            .groupType as unknown as string
        )
      ) {
        case YpGroupType.AllOurIdeas:
          return this.t("pairwiseVoting");
        case YpGroupType.IdeaGenerationAndDebate:
          return this.t("ideas");
        case YpGroupType.PsAgentWorkflow:
          return this.t("workflow");
        case YpGroupType.StaticHtml:
          return this.t("html");
        default:
          return this.t("ideas");
      }
    } else {
      return this.t("ideas");
    }
  }

  get hideGroupTypeInList() {
    return (
      (this.item as YpGroupData).configuration.hideGroupType === true ||
      (this.parentCollection as YpCommunityData | undefined)?.configuration
        ?.hideGroupTypeInList === true
    );
  }

  goToItem(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;
    event.preventDefault();
    YpNavHelpers.redirectTo(this.contentHref);
  }

  get isGroupFolder() {
    return (
      (this.collection &&
        (this.collection as YpGroupData).configuration.groupType ===
          YpGroupType.Folder) ||
      (this.collection as YpGroupData).is_group_folder
    );
  }

  get collectionItemCount() {
    if (this.statsCollectionType === "group") {
      return (this.item as YpGroupData).counter_posts || 0;
    } else if (this.statsCollectionType === "community") {
      return (this.item as YpCommunityData).counter_groups || 0;
    } else if (this.statsCollectionType === "domain") {
      return (this.item as YpDomainData).counter_communities || 0;
    } else {
      return 0;
    }
  }

  renderLogoImage() {
    return html`
      ${YpCollectionHelpers.logoImagePath(this.itemType, this.item!)
        ? html`
            <yp-image
             ?is-odd="${this.useEvenOddItemLayout && !this.isEvenIndex}"
              sizing="cover"
              ?archived="${this.archived}"
              alt=""
              ?featured="${this.featured}"
              preload
              .src="${YpCollectionHelpers.logoImagePath(
                this.itemType,
                this.item!
              )}"
              class="post-image withPointer"
            ></yp-image>
          `
        : html`<div class="post-image placeholder" aria-hidden="true">
            <md-icon>${this.isGroupFolder || (this.item as YpCommunityData).is_community_folder
              ? "folder" : this.statsCollectionType === "group" ? "lightbulb" : "groups"}</md-icon>
          </div>`}
    `;
  }

  renderCollectionType() {
    if (
      this.statsCollectionType === "group" &&
      this.item?.configuration &&
      !this.hideGroupTypeInList
    ) {
      return html`<div class="groupType" ?is-folder="${this.isGroupFolder}">
        ${this.groupTypeName}
      </div>`;
    } else {
      return nothing;
    }
  }

  renderCollectionName() {
    return html`
      <h2 class="layout horizontal collectionNameHeading">
        <yp-magic-text
          id="collectionName"
          class="collection-name"
          ?archived="${this.archived}"
          ?featured="${this.featured}"
          ?largefont="${this.largeFont}"
          .textType="${YpCollectionHelpers.nameTextType(this.itemType)}"
          .contentLanguage="${this.contentLanguage}"
          ?disableTranslation="${this.collection!.configuration
            ?.disableNameAutoTranslation}"
          textOnly
          .content="${this.contentName}"
          .contentId="${this.contentId}"
        ></yp-magic-text>
        ${
          this.collectionItemCount > 0 &&
          !(this.collection?.configuration?.hideItemCount)
            ? html`<div class="collectionItemCount">(${this.collectionItemCount})</div>`
            : nothing
        }
      </h2>
    `;
  }

  renderCollectionDescription() {
    if (!this.contentDescription) return nothing;
    return html`
      <yp-magic-text
        id="description"
        class="description layout vertical withPointer"
        ?featured="${this.featured}"
        ?largefont="${this.largeFont}"
        .textType="${YpCollectionHelpers.descriptionTextType(this.itemType)}"
        .contentLanguage="${this.contentLanguage}"
        textOnly
        removeUrls
        .content="${this.contentDescription}"
        .contentId="${this.contentId}"
        truncate="${this.grid ? 140 : 300}"
      >
      </yp-magic-text>
    `;
  }

  renderCollectionStats() {
    return html`<div class="stats" ?hidden="${this.itemType == "groupCommunityLink"}">
      <yp-collection-stats
        .collectionType="${this.statsCollectionType}"
        .collection="${this.statsCollection}"
      ></yp-collection-stats>
    </div>`;
  }

  renderCardInfo() {
    const imageAtEnd = this.useEvenOddItemLayout && !this.isEvenIndex &&
      !!YpCollectionHelpers.logoImagePath(this.itemType, this.item!);
    return html`
      <div class="collectionCardContent">
        ${imageAtEnd ? nothing : this.renderLogoImage()}
        <div class="informationText">
          ${this.renderCollectionType()} ${this.renderCollectionName()}
          ${this.renderCollectionDescription()}
          ${this.renderCollectionStats()}
        </div>
        ${imageAtEnd ? this.renderLogoImage() : nothing}
      </div>
    `;
  }

  get statsCollection() {
    if (this.itemType === "groupCommunityLink") {
      return (this.item as YpGroupData).CommunityLink!;
    } else {
      return this.item!;
    }
  }

  get statsCollectionType() {
    if (this.itemType === "groupCommunityLink") {
      return "community";
    } else if (this.itemType === "groupDataViz") {
      return "group";
    } else {
      return this.itemType!;
    }
  }

  get contentDescription() {
    if (this.itemType === "groupCommunityLink") {
      return (this.item as YpGroupData).CommunityLink!.description;
    } else {
      return this.item!.description || this.item!.objectives;
    }
  }

  get contentName() {
    if (this.itemType === "groupCommunityLink") {
      return (this.item as YpGroupData).CommunityLink!.name;
    } else {
      return this.item!.name;
    }
  }

  get contentId() {
    if (this.itemType === "groupCommunityLink") {
      return (this.item as YpGroupData).CommunityLink!.id;
    } else {
      return this.item!.id;
    }
  }

  get contentLanguage() {
    if (this.itemType === "groupCommunityLink") {
      return (this.item as YpGroupData).CommunityLink!.language;
    } else {
      return this.item!.language;
    }
  }

  get contentUrlBase() {
    if (this.itemType === "community" && (this.item as YpCommunityData).is_community_folder) {
      return "community_folder";
    }
    if (this.itemType === "groupCommunityLink") {
      return "community";
    } else if (this.itemType === "groupDataViz") {
      return "group_data_viz";
    } else {
      return this.itemType;
    }
  }

  get actAsLinkedCommunityId() {
    return (this.item as YpGroupData | undefined)?.configuration
      ?.actAsLinkToCommunityId;
  }

  get contentHref() {
    if (
      this.actAsLinkedCommunityId &&
      this.itemType !== "groupCommunityLink"
    ) {
      return `/community/${this.actAsLinkedCommunityId}`;
    } else {
      return `/${this.contentUrlBase}/${this.contentId}`;
    }
  }

  override render() {
    return this.item && this.collection
      ? html`
          <a
            href="${this.contentHref}"
            @click="${this.goToItem}"
          >
            <div
              ?featured="${this.featured}"
              class="collectionCard"
            >
              ${this.renderCardInfo()}
            </div>
          </a>
        `
      : nothing;
  }
}
