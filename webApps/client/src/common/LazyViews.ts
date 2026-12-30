import { html, type HTMLTemplateResult } from "lit";
import type { YpBaseElement } from "./yp-base-element.js";
import "@material/web/button/text-button.js";
import "@material/web/progress/linear-progress.js";

export type LoadModule = () => Promise<unknown>;

// Importing the module must register the element. Waiting on whenDefined
// alone would leave the user stuck indefinitely if a registration is missing.
export async function loadElement(tag: string, load: LoadModule) {
  if (!customElements.get(tag)) await load();
  if (!customElements.get(tag)) throw new Error("Missing custom element " + tag);
}

// Each view requests a fresh render when its import settles. Rendering from
// current properties prevents a slow import from restoring an obsolete route.
export class LazyViews {
  private loading = new Set<string>();
  private failures = new Set<string>();
  private host: YpBaseElement;

  constructor(host: YpBaseElement) {
    this.host = host;
  }

  private async start(tag: string, load: LoadModule) {
    this.loading.add(tag);
    try {
      await loadElement(tag, load);
    } catch (error) {
      console.warn("Could not load " + tag, error);
      this.failures.add(tag);
    } finally {
      this.loading.delete(tag);
      this.host.requestUpdate();
    }
  }

  render(tag: string, load: LoadModule, content: HTMLTemplateResult): HTMLTemplateResult {
    if (customElements.get(tag)) return content;
    if (this.failures.has(tag)) {
      return html`<div role="alert" class="viewLoadStatus">
        ${this.host.t("featureLoadError")}
        <md-text-button class="retryFeature" @click=${() => {
          this.failures.delete(tag);
          this.host.requestUpdate();
        }}>${this.host.t("retryAction")}</md-text-button>
      </div>`;
    }
    if (!this.loading.has(tag)) void this.start(tag, load);
    return html`<md-linear-progress indeterminate aria-label=${this.host.t("Loading")}></md-linear-progress>`;
  }
}
