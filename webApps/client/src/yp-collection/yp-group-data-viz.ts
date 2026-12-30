import { html, nothing } from "lit";
import { customElement } from "lit/decorators.js";
import "./yp-data-visualization.js";
import { YpGroup } from "./yp-group.js";

@customElement('yp-group-data-viz')
export class YpGroupDataViz extends YpGroup {
  override render() {
    return html`
      <div class="topContainer">${this.renderHeader()}</div>
      ${this.collection
        ? html`
            <yp-data-visualization
              .group="${this.collection as YpGroupData}"
            ></yp-data-visualization>
          `
        : nothing}
    `;
  }
}
