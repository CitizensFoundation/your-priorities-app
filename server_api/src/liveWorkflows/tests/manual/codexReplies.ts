/** VM events can arrive after turn.completed, including the final sentence. */
export class CodexReplies {
  private turnId?: string;
  private completed = false;
  private readonly messages = new Map<
    string,
    { turnId?: string; text?: string; phase?: string }
  >();

  observe(event: YpWorkflowEvent) {
    if (event.type !== "session.event") return;
    const { eventType, itemId, turnId, payload } = event.data;
    const data = payload as
      | {
          item?: { id?: string; type?: string; phase?: string };
          turn?: { id?: string };
          phase?: string;
          itemId?: string;
          turnId?: string;
          text?: string;
        }
      | undefined;
    const turn = typeof turnId === "string" ? turnId : data?.turnId;
    if (eventType === "turn.completed") {
      this.completed = true;
      this.turnId = turn ?? data?.turn?.id;
      return;
    }
    const id =
      typeof itemId === "string" ? itemId : (data?.itemId ?? data?.item?.id);
    const phase = data?.phase ?? data?.item?.phase;
    if (eventType === "message.completed") {
      this.messages.set(id ?? String(event.seq), {
        turnId: turn,
        text: data?.text ?? "",
        phase: phase ?? (id ? this.messages.get(id)?.phase : undefined),
      });
    } else if (
      id &&
      (eventType === "message.delta" ||
        (eventType === "item.started" && data?.item?.type === "agentMessage"))
    ) {
      const previous = this.messages.get(id);
      if (!previous) this.messages.set(id, { turnId: turn, phase });
      else if (phase && !previous.phase) previous.phase = phase;
    }
  }

  private get current() {
    return [...this.messages.values()].filter(
      (message) => !this.turnId || message.turnId === this.turnId,
    );
  }

  get ready() {
    const messages = this.current;
    if (!this.completed || messages.some(({ text }) => text === undefined)) return false;
    // Some providers omit phases. Ordered delivery covers those messages.
    const last = messages.findLast(({ text }) => text?.trim());
    return !!last && last.phase !== "commentary" && last.phase !== "partial_answer";
  }

  get texts() {
    return this.current.flatMap(({ text }) => (text?.trim() ? [text] : []));
  }
}
