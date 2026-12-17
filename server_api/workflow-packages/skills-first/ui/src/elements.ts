import { LitElement } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import { customElement } from "lit/decorators.js";

// The run-scoped document owns the typography, responsive layout and theme.
export class AnalyzerElement extends LitElement {
  private readonly mobile = window.matchMedia("(max-width: 767px)");
  private readonly resize = () => this.requestUpdate();
  protected get isMobile() {
    return this.mobile.matches;
  }
  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback() {
    super.connectedCallback();
    this.mobile.addEventListener("change", this.resize);
  }

  override disconnectedCallback() {
    this.mobile.removeEventListener("change", this.resize);
    super.disconnectedCallback();
  }
}

export type Styles = Record<string, number | string | undefined | null>;
const unitless = new Set([
  "opacity",
  "lineHeight",
  "fontWeight",
  "flex",
  "flexGrow",
  "flexShrink",
  "order",
  "zIndex",
]);
export function styles(values: Styles) {
  const css: Record<string, string | null | undefined> = {};
  for (const [name, value] of Object.entries(values)) {
    css[name] = typeof value === "number" ? (unitless.has(name) ? String(value) : value + "px") : value;
  }
  return styleMap(css);
}

// Fixed-position menus share outside-click and Escape handling. Listeners
// exist only while the corresponding disclosure is mounted.
@customElement("sf-popup")
export class Popup extends HTMLElement {
  private readonly dismiss = () => this.dispatchEvent(new Event("dismiss"));
  private readonly outside = (event: MouseEvent) => {
    if (!event.composedPath().includes(this)) this.dismiss();
  };
  private readonly escape = (event: KeyboardEvent) => {
    if (event.key === "Escape") this.dismiss();
  };
  connectedCallback() {
    document.addEventListener("mousedown", this.outside);
    document.addEventListener("keydown", this.escape);
  }
  disconnectedCallback() {
    document.removeEventListener("mousedown", this.outside);
    document.removeEventListener("keydown", this.escape);
  }
}
