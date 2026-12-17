import { html, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { AnalyzerElement, styles, type Styles } from "../elements";
import { GlossaryLink } from "./GlossaryLink";

export type ConditionOp =
  | "none"
  | "is_empty"
  | "is_not_empty"
  | "contains"
  | "not_contains"
  | "starts_with"
  | "ends_with"
  | "is_exactly";

export type ColumnFilterState =
  | { kind: "condition"; op: ConditionOp; value: string }
  | { kind: "values"; op: "in" | "not_in"; values: string[] };

// Keep individual predicates within skillsFirstAnalyzer/service.ts limits.
const MAX_VALUES = 10_000;
const MAX_TEXT = 2_000;
export const VALUE_PAGE_SIZE = 100;

const CONDITION_OPS: { value: ConditionOp; label: string; needsInput: boolean }[] = [
  { value: "none", label: "None", needsInput: false },
  { value: "is_empty", label: "Is empty", needsInput: false },
  { value: "is_not_empty", label: "Is not empty", needsInput: false },
  { value: "contains", label: "Text contains", needsInput: true },
  { value: "not_contains", label: "Text does not contain", needsInput: true },
  { value: "starts_with", label: "Text starts with", needsInput: true },
  { value: "ends_with", label: "Text ends with", needsInput: true },
  { value: "is_exactly", label: "Text is exactly", needsInput: true },
];

interface Props {
  column: string;
  columnLabel: string;
  /** Bounding rect of the trigger; menu flips up/down by space. */
  anchor?: DOMRect | null;
  sortActive: "asc" | "desc" | null;
  current: ColumnFilterState | null;
  // Async-fetched distinct values for this column. null while loading.
  distinctValues: string[] | null;
  loadingValues: boolean;
  valuesFailed: boolean;
  offset: number;
  hasMore: boolean;
  onValues: (search: string, offset: number, debounce?: boolean) => void;

  onSort: (dir: "asc" | "desc") => void;
  onApply: (next: ColumnFilterState | null) => void;
  onClose: () => void;
}

export default function ColumnFilterMenu(options: Props) {
  return html`<sf-popup @dismiss=${options.onClose}
    ><sf-column-filter .options=${options}></sf-column-filter
  ></sf-popup>`;
}
@customElement("sf-column-filter")
export class ColumnFilter extends AnalyzerElement {
  @property({ attribute: false }) options!: Props;
  @state() private draftCondition: { op: ConditionOp; value: string } = { op: "none", value: "" };
  @state() private draft = { include: false, values: new Set<string>() };
  @state() private valueSearch = "";
  @state() private showCondition = false;
  @state() private showValues = true;

  protected override willUpdate(changed: PropertyValues) {
    if (
      changed.has("options") &&
      (changed.get("options") as Props | undefined)?.column !== this.options.column
    ) {
      const { current } = this.options;
      this.draftCondition =
        current?.kind === "condition" ? { op: current.op, value: current.value } : { op: "none", value: "" };
      this.draft = {
        include: current?.kind === "values" && current.op === "in",
        values: new Set(current?.kind === "values" ? current.values : []),
      };
      this.valueSearch = "";
      this.showCondition = current?.kind === "condition";
      this.showValues = !this.showCondition;
    }
  }
  protected override render() {
    const {
      column,
      columnLabel,
      anchor,
      sortActive,
      distinctValues,
      loadingValues,
      valuesFailed,
      offset,
      hasMore,
      onValues,
      onSort,
      onApply,
      onClose,
    } = this.options;
    const { draftCondition, draft, valueSearch, showCondition, showValues } = this;
    const filteredValues = distinctValues ?? [];
    const visibleCount = filteredValues.length;
    const checked = (v: string) => draft.include === draft.values.has(v);
    const toggleValue = (value: string) => {
      const values = new Set(draft.values);
      if (values.has(value)) values.delete(value);
      else values.add(value);
      this.draft = { ...draft, values };
    };
    const selectVisible = (select: boolean) => {
      // Clearing the list starts an inclusion set without copying every ID.
      if (!valueSearch.trim()) {
        this.draft = { include: !select, values: new Set<string>() };
        return;
      }
      const values = new Set(draft.values);
      for (const v of filteredValues) {
        if (select === draft.include) values.add(v);
        else values.delete(v);
      }
      this.draft = { ...draft, values };
    };

    const conditionActive = showCondition && draftCondition.op !== "none";
    const valueFilter = (() => {
      if (conditionActive || !showValues || (!draft.include && !draft.values.size)) return null;
      // The menu only knows values inside the current search and sibling
      // filters. Its complement could change meaning when those filters clear.
      const values = [...draft.values];
      if (values.length > MAX_VALUES || values.some((v) => v.length > MAX_TEXT)) return "too-large";
      return { kind: "values", op: draft.include ? "in" : "not_in", values } as const;
    })();

    const apply = () => {
      // Precedence: a non-"none" condition wins; else a values filter (if any
      // value is unchecked); else nothing — clear the column's filter.
      if (showCondition && draftCondition.op !== "none") {
        onApply({ kind: "condition", op: draftCondition.op, value: draftCondition.value });
      } else {
        if (valueFilter === "too-large") return;
        onApply(valueFilter);
      }
      onClose();
    };

    const opMeta = CONDITION_OPS.find((o) => o.value === draftCondition.op)!;

    // Fixed positioning so the menu is never clipped by the table's
    // scroll container. Flip above the trigger when there isn't room below.
    const W = 288,
      EST_H = 392;
    let posStyle: Styles;
    if (anchor) {
      const left = Math.min(anchor.left, window.innerWidth - W - 8);
      const flipUp =
        anchor.bottom + EST_H + 8 > window.innerHeight && anchor.top > window.innerHeight - anchor.bottom;
      posStyle = flipUp
        ? {
            position: "fixed",
            left,
            bottom: window.innerHeight - anchor.top + 4,
            width: W,
            maxHeight: Math.max(220, anchor.top - 16),
            overflowY: "auto",
          }
        : {
            position: "fixed",
            left,
            top: anchor.bottom + 4,
            width: W,
            maxHeight: Math.max(220, window.innerHeight - anchor.bottom - 16),
            overflowY: "auto",
          };
    } else {
      posStyle = { position: "fixed", left: 16, top: 80, width: W, maxHeight: "70vh", overflowY: "auto" };
    }

    return html`<div
      class="z-[60] bg-white border border-gray-300 rounded-md shadow-xl text-sm flex flex-col items-stretch normal-case"
      style=${styles(posStyle)}
      @click=${(e: MouseEvent & { currentTarget: HTMLElement }) => e.stopPropagation()}
    >
      <div class="px-3 py-2 border-b border-gray-200 flex items-baseline justify-between gap-2">
        <span class="text-xs text-gray-500 font-semibold uppercase tracking-wide truncate"
          >${columnLabel}</span
        >
        ${GlossaryLink({ field: column, children: html`What this means &rarr;` })}
      </div>

      <button
        type="button"
        @click=${() => {
          onSort("asc");
          onClose();
        }}
        class=${`block w-full text-left px-3 py-2 hover:bg-gray-100 ${sortActive === "asc" ? "font-semibold text-blue-700" : ""}`}
      >
        Sort A to Z
      </button>
      <button
        type="button"
        @click=${() => {
          onSort("desc");
          onClose();
        }}
        class=${`block w-full text-left px-3 py-2 hover:bg-gray-100 ${sortActive === "desc" ? "font-semibold text-blue-700" : ""}`}
      >
        Sort Z to A
      </button>

      <div class="border-t border-gray-200"></div>

      <button
        @click=${() => (this.showCondition = !this.showCondition)}
        class="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-gray-50 font-medium text-gray-800"
      >
        <span class="text-xs">${showCondition ? "▼" : "▶"}</span>
        Filter by condition
      </button>
      ${
        showCondition
          ? html`<div class="px-3 pb-3 space-y-2">
              <select
                @change=${(e: Event & { target: HTMLSelectElement }) => (this.draftCondition = { ...this.draftCondition, op: e.target.value as ConditionOp })}
                class="w-full text-sm border border-gray-300 rounded px-2 py-1.5 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                ${CONDITION_OPS.map(
                  (o) =>
                    html`<option value=${o.value} ?selected=${o.value === draftCondition.op}>
                      ${o.label}
                    </option>`,
                )}
              </select>
              ${
                opMeta.needsInput
                  ? html`<input
                      type="text"
                      .value=${draftCondition.value}
                      @input=${(e: Event & { target: HTMLInputElement }) => (this.draftCondition = { ...this.draftCondition, value: e.target.value })}
                      maxlength=${MAX_TEXT}
                      placeholder="Value"
                      class="w-full text-sm border border-gray-300 rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />`
                  : null
              }
            </div>`
          : null
      }

      <div class="border-t border-gray-200"></div>

      <button
        @click=${() => (this.showValues = !this.showValues)}
        class="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-gray-50 font-medium text-gray-800"
      >
        <span class="text-xs">${showValues ? "▼" : "▶"}</span>
        Filter by values
      </button>
      ${
        showValues
          ? html`<div class="px-3 pb-3 space-y-2">
              <div class="flex items-center justify-between text-xs">
                <div class="flex items-center gap-1">
                  <button
                    @click=${() => selectVisible(true)}
                    class="text-blue-600 hover:underline"
                    ?disabled=${loadingValues || valuesFailed}
                  >
                    ${valueSearch.trim() ? "Select page" : "Select all"}
                  </button>
                  <span class="text-gray-400">·</span>
                  <button
                    @click=${() => selectVisible(false)}
                    class="text-blue-600 hover:underline"
                    ?disabled=${loadingValues || valuesFailed}
                  >
                    ${valueSearch.trim() ? "Clear page" : "Clear"}
                  </button>
                </div>
                <span class="text-gray-500">
                  ${loadingValues ? "Loading…" : visibleCount ? `${offset + 1}–${offset + visibleCount}` : ""}
                </span>
              </div>

              <input
                type="text"
                .value=${valueSearch}
                maxlength=${MAX_TEXT}
                @input=${(e: Event & { target: HTMLInputElement }) => {
                  this.valueSearch = e.target.value;
                  onValues(this.valueSearch, 0, true);
                }}
                placeholder="Search values…"
                class="w-full text-sm border border-gray-300 rounded px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />

              <div class="max-h-48 overflow-auto border border-gray-200 rounded">
                ${
                  loadingValues
                    ? html`<div class="px-2 py-3 text-xs text-gray-500 text-center animate-pulse">
                        Loading values…
                      </div>`
                    : null
                }
                ${valuesFailed ? html`<p role="alert">Couldn’t load values. Reopen the menu to retry.</p>` : null}
                ${
                  !valuesFailed && !loadingValues && filteredValues.length === 0
                    ? html`<div class="px-2 py-3 text-xs text-gray-500 text-center">No values</div>`
                    : null
                }
                ${
                  !loadingValues
                    ? filteredValues.map((v) => {
                        const label = v === "" || v == null ? "(Blanks)" : v;
                        return html`<label
                          class="flex items-center gap-2 px-2 py-1 hover:bg-gray-50 cursor-pointer text-sm truncate"
                        >
                          <input
                            type="checkbox"
                            .checked=${checked(v)}
                            @change=${() => toggleValue(v)}
                            class="shrink-0"
                          />
                          <span class="truncate" title=${label ?? ""}>${label}</span>
                        </label>`;
                      })
                    : null
                }
              </div>

              ${offset || hasMore ? html`
                <div class="flex items-center justify-between text-xs">
                  <button type="button" aria-label="Previous values" ?disabled=${!offset}
                    @click=${() => onValues(valueSearch, Math.max(0, offset - VALUE_PAGE_SIZE))}
                    class="text-blue-600 disabled:text-gray-400">Previous</button>
                  <span>${hasMore ? "More values available" : "Last page"}</span>
                  <button type="button" aria-label="Next values" ?disabled=${!hasMore}
                    @click=${() => onValues(valueSearch, offset + visibleCount)}
                    class="text-blue-600 disabled:text-gray-400">Next</button>
                </div>` : null}
              <div class="text-xs text-gray-500">
                ${draft.include ? `${draft.values.size} selected` :
                  draft.values.size ? `${draft.values.size} excluded` : "All values selected"}
              </div>
            </div>`
          : null
      }
      ${
        valueFilter === "too-large"
          ? html`<p role="alert" class="px-3 py-2 text-red-700">
              Choose up to 10,000 values of at most 2,000 characters each. For longer text, use a “Text
              contains” condition.
            </p>`
          : null
      }
      <div class="border-t border-gray-200 flex justify-end gap-2 px-3 py-2 bg-gray-50">
        <button @click=${onClose} class="text-sm px-3 py-1 rounded border border-gray-300 hover:bg-white">
          Cancel
        </button>
        <button
          ?disabled=${valueFilter === "too-large"}
          @click=${apply}
          class="text-sm px-3 py-1 rounded bg-green-700 text-white hover:bg-green-800 font-medium"
        >
          OK
        </button>
      </div>
    </div>`;
  }
}
