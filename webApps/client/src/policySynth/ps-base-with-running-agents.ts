import { property } from "lit/decorators.js";
import { YpBaseElement } from "../common/yp-base-element.js";

export class PsBaseWithRunningAgentObserver extends YpBaseElement {
  @property({ type: Number })
  currentRunningAgentId: number | undefined;

  private readonly agentChanged = this.handleAgentChange.bind(this);

  override connectedCallback(): void {
    super.connectedCallback();
    this.currentRunningAgentId = window.psAppGlobals.currentRunningAgentId;
    window.psAppGlobals.addCurrentAgentListener(this.agentChanged);
  }

  override disconnectedCallback(): void {
    window.psAppGlobals.removeCurrentAgentListener(this.agentChanged);
    super.disconnectedCallback();
  }

  handleAgentChange(currentRunningAgentId: number | undefined) {
    this.currentRunningAgentId = currentRunningAgentId;
  }
}

