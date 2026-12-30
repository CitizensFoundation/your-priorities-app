import { html, css, nothing } from "lit";
import { property, customElement } from "lit/decorators.js";

import { YpBaseElement } from "../common/yp-base-element.js";
import { YpMediaHelpers } from "../common/YpMediaHelpers.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";

import "../common/yp-image.js";
import "@material/web/icon/icon.js";
import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";

import { CategoryCounts } from "../yp-category/CategoryCounts.js";
import "@material/web/button/text-button.js";
import { MdOutlinedSelect } from "@material/web/select/outlined-select.js";

@customElement("yp-posts-filter")
export class YpPostsFilter extends YpBaseElement {
  @property({ type: Object })
  group!: YpGroupData;

  @property({ type: String })
  filterName: string | undefined;

  @property({ type: String })
  filter = "newest";

  @property({ type: Number })
  categoryId: number | undefined;

  @property({ type: String })
  subTitle = "";

  @property({ type: String })
  searchingFor: string | undefined;

  @property({ type: Boolean })
  showFilter = true;

  @property({ type: Number })
  postsCount: number | undefined;

  @property({ type: String })
  tabName: string | undefined;

  private readonly counts = new CategoryCounts(this, () => [this.group, this.tabName]);

  static override get styles() {
    return [super.styles, css`
      :host { display: block; min-width: 0; }
      .mainContainer { display: flex; flex-wrap: wrap; gap: var(--yp-control-gap, 0.75rem); }
      .mainContainer > div { min-width: 0; flex: 1 1 10.75rem; }
      md-outlined-select { overflow-wrap: anywhere; min-width: 0; width: 100%; box-sizing: border-box; }
      md-select-option { min-height: 44px; overflow-wrap: anywhere; }
      .catImage { width: 24px; height: 24px; margin-inline-end: 8px; }
    `];
  }

  override render() {
    return html`
      <div class="mainContainer">
        ${this.showFilter
          ? html`
              <div>
                <md-outlined-select
                  id="mainListMenu"
                  .value="${this.filter}"
                  label="${this.t("sortIdeas")}"
                  .displayText=${this.sortLabel}
                  @change="${this._changeFilter}"
                >
                  ${this.filter === "oldest" || this.filter === "alphabetical"
                    ? html`<md-select-option .value=${this.filter}>
                        <span>${this.sortLabel}</span>
                      </md-select-option>` : nothing}
                  <md-select-option graphic="icon" value="top">
                    <span>${this.t("post.top")}</span>
                  </md-select-option>
                  <md-select-option value="newest" graphic="icon">
                    <span>${this.t("post.newest")}</span>
                  </md-select-option>
                  <md-select-option value="most_debated" graphic="icon">
                    <span>${this.t("post.most_debated")}</span>
                  </md-select-option>
                  <md-select-option value="random" graphic="icon">
                    <span>${this.t("post.random")}</span>
                  </md-select-option>
                </md-outlined-select>
              </div>
            `
          : nothing}
        ${this.counts.failed ? html`<div role="alert">
          ${this.t("loadCategoriesFailed")}
          <md-text-button @click=${this.counts.retry}>${this.t("retryAction")}</md-text-button>
        </div>` : nothing}
        ${this.categoriesWithCount.length
          ? html`
              <div class="layout vertical">
                <md-outlined-select
                  id="categoriesMenu"
                  @change="${this._changeCategory}"
                  class="dropdown-content wrap categoriesDropdownMenu"
                  .value="${this.categoryId ? this.categoryId.toString() : "-1"}"
                  .displayText=${this.categoryLabel}
                  label="${this.t("post.categoryMenuLabel")}"
                >
                  <md-select-option data-category-id="-1" value="-1">
                    <md-icon slot="start" aria-hidden="true">select_all</md-icon>
                    <span slot="headline">${this.t("categories.the_all")} (${this.counts.total})</span>
                  </md-select-option>

                  ${this.categoriesWithCount.map(category => {
                    const icon = this._categoryImageSrc(category);
                    return html`
                      <md-select-option
                        data-category-id="${category.id}"
                        data-category-name="${category.name}"
                        .value=${category.id.toString()}
                      >
                        ${icon ? html`<yp-image slot="start" aria-hidden="true"
                          sizing="cover" class="catImage" height="24" width="24"
                          alt="" .src=${icon}></yp-image>` : nothing}
                        <span slot="headline">${category.name} (${category.count})</span>
                      </md-select-option>
                    `;
                  })}
                </md-outlined-select>
              </div>
            `
          : nothing}
      </div>
    `;
  }

  private get sortLabel() {
    if (this.filter === "oldest") return this.t("sortOldest");
    if (this.filter === "alphabetical") return this.t("sortAlphabetical");
    return this.t("post." + this.filter);
  }

  get categoriesWithCount() {
    return this.counts.categories.filter(item => item.count || item.id === this.categoryId);
  }

  get categoryName() {
    return this.group?.Categories?.find(item => item.id === this.categoryId)?.name;
  }

  private get categoryLabel() {
    const item = this.counts.categories.find(option => option.id === this.categoryId);
    return item ? `${item.name} (${item.count})` :
      `${this.t("categories.the_all")} (${this.counts.total})`;
  }

  _changeFilter(event: Event) {
    const value = (event.target as MdOutlinedSelect).value;
    if (value && value !== this.filter) {
      this.filter = value;
      this.fire("yp-filter-changed", this.filter);
      this._updateAfterFiltering();
    }
  }

  _changeCategory(event: Event) {
    const id = Number((event.target as MdOutlinedSelect).value);
    const category = this.counts.categories.find(item => item.id === id);
    if (category?.id !== this.categoryId) {
      this.categoryId = category?.id;
      this.fire("yp-filter-category-change", this.categoryId ?? null);
      this._updateAfterFiltering();
    }
  }

  buildPostsUrlPath() {
    let path = `/group/${this.group.id}/${this.tabName}/posts/${encodeURIComponent(this.filter)}`;
    if (this.categoryId) path += `/${this.categoryId}/${encodeURIComponent(this.categoryName ?? "")}`;
    return path;
  }

  searchFor(value: string) {
    this.searchingFor = value.trim();
    window.appGlobals.originalQueryParameters["searchingFor"] = this.searchingFor;
    YpNavHelpers.redirectTo(this.buildPostsUrlPath());
    this.fire("yp-search-changed", this.searchingFor);
  }

  _updateAfterFiltering() {
    window.appGlobals.activity("change", "filter", this.buildPostsUrlPath());
    this.fire("refresh-group");
  }

  _categoryImageSrc(category: YpCategoryData) {
    return YpMediaHelpers.getImageFormatUrl(category.CategoryIconImages, 0);
  }
}
