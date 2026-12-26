import { ref } from "lit/directives/ref.js";
import type { Grid, GridBodyRenderer, GridColumn, GridRowDetailsRenderer } from "@vaadin/grid/vaadin-grid.js";

// The grid and column custom elements have generic row types. Bind the
// properties together so tsc checks the selection and renderer against T.
export function gridRows<T>(
  items: T[] | undefined,
  selected: T[],
  active: T | undefined,
  details: GridRowDetailsRenderer<T>
) {
  return ref(element => {
    if (!element) return;
    const grid = element as Grid<T>;
    grid.items = items;
    grid.selectedItems = selected;
    grid.activeItem = active;
    grid.rowDetailsRenderer = details;
  });
}

export function columnRenderer<T>(renderer: GridBodyRenderer<T>) {
  return ref(element => {
    if (element) (element as GridColumn<T>).renderer = renderer;
  });
}

export function textColumn<T>(value: (item: T) => unknown) {
  return columnRenderer<T>((root, _column, { item }) => {
    root.textContent = String(value(item) ?? "");
  });
}
