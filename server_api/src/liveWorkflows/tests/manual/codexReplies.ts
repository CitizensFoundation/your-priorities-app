/** VM events can arrive after turn.completed, including the final sentence. */
export class CodexReplies {
  private turnId?: string;
  private readonly messages = new Map<
    string,
    { turnId?: string; text?: string }
  >();

  observe(event: YpWorkflowEvent) {
    if (event.type !== "session.event") return;
    const { eventType, itemId, turnId, payload } = event.data;
    const data = payload as
      | {
          item?: { id?: string; type?: string };
          turn?: { id?: string };
          itemId?: string;
          turnId?: string;
          text?: string;
        }
      | undefined;
    const turn = typeof turnId === "string" ? turnId : data?.turnId;
    if (eventType === "turn.completed") {
      this.turnId = turn ?? data?.turn?.id;
      return;
    }
    const id =
      typeof itemId === "string" ? itemId : (data?.itemId ?? data?.item?.id);
    if (eventType === "message.completed") {
      this.messages.set(id ?? String(event.seq), {
        turnId: turn,
        text: data?.text ?? "",
      });
    } else if (
      id &&
      !this.messages.has(id) &&
      (eventType === "message.delta" ||
        (eventType === "item.started" && data?.item?.type === "agentMessage"))
    ) {
      this.messages.set(id, { turnId: turn });
    }
  }

  private get current() {
    return [...this.messages.values()].filter(
      (message) => !this.turnId || message.turnId === this.turnId,
    );
  }

  get ready() {
    return (
      this.current.every((message) => message.text !== undefined) &&
      this.texts.length > 0
    );
  }

  get texts() {
    return this.current.flatMap(({ text }) => (text?.trim() ? [text] : []));
  }
}
