import { LitVirtualizer } from "@lit-labs/virtualizer";
import { ref } from "lit/directives/ref.js";
import { provideResizeObserver } from "@lit-labs/virtualizer/polyfillLoaders/ResizeObserver.js";

// Keep items, their renderer and optional key on the same generic type.
// A tag name alone cannot tell the template checker which row type is used.
export function virtualList<T>(
  items: T[],
  renderItem: LitVirtualizer<T>["renderItem"],
  keyFunction?: LitVirtualizer<T>["keyFunction"]
) {
  return ref(element => {
    if (!(element instanceof LitVirtualizer)) return;
    const list: LitVirtualizer<T> = element;
    if (keyFunction) list.keyFunction = keyFunction;
    list.renderItem = renderItem;
    list.items = items;
  });
}

// The virtualizer measures children, then changes the height of their parent.
// Scheduling that work outside ResizeObserver delivery prevents a second
// layout in the same observer loop. Only Lit virtualizers use this observer.
if (typeof ResizeObserver !== "undefined") {
  class VirtualizerResizeObserver extends ResizeObserver {
    private entries = new Map<Element, ResizeObserverEntry>();
    private frame?: number;

    constructor(callback: ResizeObserverCallback) {
      super(entries => {
        for (const entry of entries) this.entries.set(entry.target, entry);
        this.frame ??= requestAnimationFrame(() => {
          this.frame = undefined;
          const pending = Array.from(this.entries.values());
          this.entries.clear();
          if (pending.length) callback(pending, this);
        });
      });
    }

    override unobserve(target: Element) {
      this.entries.delete(target);
      super.unobserve(target);
    }

    override disconnect() {
      if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      this.entries.clear();
      this.frame = undefined;
      super.disconnect();
    }
  }

  provideResizeObserver(VirtualizerResizeObserver);
}
