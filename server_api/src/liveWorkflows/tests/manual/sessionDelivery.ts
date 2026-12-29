import type { VmSessionEventPayload } from "../../contracts/index.js";
import type { VmSessionEventSink } from "../../vm/commands/sessionStartCommandHandler.js";
import type { ManualCodexUsage } from "./codexUsage.js";

export class ManualSessionDelivery implements VmSessionEventSink {
  private tail = Promise.resolve();

  constructor(
    private readonly usage: Pick<ManualCodexUsage, "record">,
    private readonly send: (event: VmSessionEventPayload) => Promise<void>,
  ) {}

  async publishSessionEvent(event: VmSessionEventPayload) {
    // Reserve the next POST synchronously. A failed usage write must neither
    // skip this event nor let a later completion overtake an in-flight POST.
    const post = this.tail.then(() => this.send(event));
    this.tail = post.catch(() => undefined);
    await Promise.all([post, this.usage.record(event)]);
  }

  drain() {
    return this.tail;
  }
}
