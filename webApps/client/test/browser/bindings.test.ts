import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import { render } from "lit";
import type { Grid } from "@vaadin/grid/vaadin-grid.js";
import "@vaadin/grid/vaadin-grid.js";
import "@vaadin/grid/vaadin-grid-column.js";
import { gridRows, textColumn } from "../../src/yp-moderation/grid-bindings.js";
import { configValue } from "../../src/admin/config-value.js";

it("updates grid rows, selection and plain text without interpreting user markup", async () => {
  type Row = { id: number; name: string };
  const root = await fixture<HTMLElement>(html`<main></main>`);
  const show = (row: Row) => render(html`
    <vaadin-grid ${gridRows([row], [row], row, (node, _, { item }) => {
      node.textContent = String(item.id);
    })}>
      <vaadin-grid-column ${textColumn<Row>(item => item.name)}></vaadin-grid-column>
    </vaadin-grid>
  `, root);
  const one = { id: 1, name: "<i>One</i>" };
  show(one);
  const grid = root.querySelector<Grid<Row>>("vaadin-grid")!;
  await waitUntil(() => grid.textContent?.includes(one.name) === true);
  expect(grid.querySelector("i")).to.equal(null);
  expect(grid.activeItem).to.equal(one);
  expect(grid.selectedItems).to.deep.equal([one]);
  const two = { id: 2, name: "Two" };
  show(two);
  await waitUntil(() => grid.textContent?.includes(two.name) === true);
  expect(grid.activeItem).to.equal(two);
  expect(grid.selectedItems).to.deep.equal([two]);
});

it("reads scalar admin settings without evaluating expressions or inherited properties", () => {
  const item = { configuration: { count: 0, active: false, label: "Example" } };
  expect(configValue(item, "configuration.count")).to.equal(0);
  expect(configValue(item, "configuration.active")).to.equal(false);
  expect(configValue(item, "configuration.label")).to.equal("Example");
  expect(configValue(item, "configuration")).to.equal(undefined);
  expect(configValue(item, "configuration.label.toUpperCase()")).to.equal(undefined);
  expect(configValue(Object.create(item), "configuration.count")).to.equal(undefined);
});
