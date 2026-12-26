const THIRTY_SECONDS = 30_000;

export class AnalyticsTimer {
  private listeners = new Set<() => void>();
  private intervalId?: number;

  onTick(listener: () => void, signal?: AbortSignal) {
    if (signal?.aborted || this.listeners.has(listener)) return;
    this.listeners.add(listener);
    this.intervalId ??= window.setInterval(() => this.dispatchTick(), THIRTY_SECONDS);
    signal?.addEventListener("abort", () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.stop();
    }, { once: true });
  }

  dispatchTick() {
    for (const listener of this.listeners) listener();
  }

  stop() {
    window.clearInterval(this.intervalId);
    this.intervalId = undefined;
    this.listeners.clear();
  }
}
