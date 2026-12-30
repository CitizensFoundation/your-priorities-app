import { html, css, nothing, TemplateResult } from "lit";

import { property, customElement } from "lit/decorators.js";

import { YpBaseElement } from "../common/yp-base-element.js";
import { ShadowStyles } from "../common/ShadowStyles.js";
import { YpCollectionHelpers } from "../common/YpCollectionHelpers.js";
import { virtualList } from "../common/virtualizer.js";
import type { LitVirtualizer } from "@lit-labs/virtualizer";
import { flow } from "@lit-labs/virtualizer/layouts/flow.js";
import { grid } from "@lit-labs/virtualizer/layouts/grid.js";

import type { YpCollectionItemCard } from "./yp-collection-item-card.js";

import "./yp-collection-item-card.js";

@customElement("yp-collection-items-list")
export class YpCollectionItemsList extends YpBaseElement {
  @property({ type: Object })
  collection: YpCollectionData | undefined;

  @property({ type: Array })
  collectionItems: Array<YpCollectionData> | undefined;

  @property({ type: String })
  collectionItemType!: string;

  @property({ type: Array })
  sortedCollectionItems: Array<YpCollectionData> | undefined;

  @property({ type: Boolean, reflect: true })
  grid = false;

  @property({ type: Boolean })
  useEvenOddItemLayout = false;

  static override get styles() {
    return [
      super.styles,
      ShadowStyles,
      css`
        :host {
          display: block;
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
          padding-inline: 64px;
        }
        lit-virtualizer { display: block; width: 100%; }

        .card, .topLevelListItem {
          box-sizing: border-box;
          width: 100%;
          min-width: 0;
        }

        @media (max-width: 960px) {
          :host { padding-inline: 1rem; }
        }
      `,
    ];
  }

  get effectiveGrid() {
    return this.grid && this.wide && !this.largeFont;
  }

  override render() {
    return this.sortedCollectionItems
      ? html`
          <lit-virtualizer
            id="list"
            role="main"
            .layout="${this.effectiveGrid
              ? grid({
                  itemSize: { width: "420px", height: "556px" },
                  gap: "32px",
                  justify: "center",
                  padding: "0",
                })
              : flow()}"
            aria-label="${this.t(this.pluralItemType)}"
            ${virtualList(this.sortedCollectionItems, this.renderItem.bind(this), item => item.id)}
          ></lit-virtualizer>
        `
      : nothing;
  }

  renderItem(item: YpCollectionData, index: number): TemplateResult {
    return html`
      <div class="layout vertical center-center topLevelListItem">
        <yp-collection-item-card
          class="card"
          .index="${index}"
          .parentCollection="${this.collection}"
          ?grid="${this.effectiveGrid}"
          ?useEvenOddItemLayout="${this.useEvenOddItemLayout &&
          this.wide &&
          !this.effectiveGrid}"
          .item="${item}"
          @click=${this._selectedItemChanged}
        ></yp-collection-item-card>
      </div>
    `;
  }

  get pluralItemType() {
    if (this.collectionItemType == "community") {
      return "communities";
    } else if (this.collectionItemType == "group") {
      return "groups";
    } else if (this.collectionItemType == "post") {
      return "posts";
    } else {
      return "unknownItemType";
    }
  }

  async refresh() {}

  protected override willUpdate(changes: Map<PropertyKey, unknown>) {
    super.willUpdate(changes);
    if (!changes.has("collection") && !changes.has("collectionItems")) return;
    if (this.collection && this.collectionItems) {
      const splitCommunities = YpCollectionHelpers.splitByStatus(
        this.collectionItems,
        this.collection.configuration
      );

      this.sortedCollectionItems = splitCommunities.featured.concat(
        splitCommunities.active.concat(splitCommunities.archived)
      );
    } else {
      this.sortedCollectionItems = undefined;
    }
  }

  // The virtualizer renders each row with itself as the Lit event host.
  private _selectedItemChanged = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const card = event.currentTarget as YpCollectionItemCard;
    const item = card.item;

    if (this.collectionItemType && item) {
      window.appGlobals.activity(
        "open",
        this.collectionItemType,
        card.contentHref,
        { id: item.id }
      );

      if (this.collectionItemType === "community") {
        const community = item as YpCommunityData;
        if ((this.collection as YpCommunityData)?.is_community_folder) {
          window.appGlobals.cache.backToFolderCommunityItems[this.collection!.id] = community;
        } else if (community.domain_id != null) {
          window.appGlobals.cache.backToDomainCommunityItems[community.domain_id] = community;
        }
      } else if (this.collectionItemType === "group" && item) {
        const group = item as YpGroupData;
        // Retain the scroll target. A card can have stale participation
        // settings, so leave loading the group itself to the detail page.
        window.appGlobals.cache.backToCommunityGroupItems[group.community_id] = group;
      }
    }
  };

  scrollToItem(item: YpDatabaseItem | undefined) {
    if (item && this.sortedCollectionItems) {
      for (let i = 0; i < this.sortedCollectionItems.length; i++) {
        if (this.sortedCollectionItems[i].id === item.id) {
          (this.$$("#list") as LitVirtualizer | null)?.element(i)?.scrollIntoView({ block: "nearest" });
          break;
        }
      }
      this.fireGlobal("yp-refresh-activities-scroll-threshold");
    }
  }
}
