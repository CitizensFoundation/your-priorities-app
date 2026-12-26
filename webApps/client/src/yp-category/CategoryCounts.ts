import type { ReactiveController, ReactiveControllerHost } from "lit";

// Shared by the category portal and the idea list's category picker.
export class CategoryCounts implements ReactiveController {
  categories: YpCategoryData[] = [];
  total = 0;
  failed = false;
  private group?: YpGroupData;
  private tab?: string;
  private request?: AbortController;
  private connected = false;

  constructor(
    private host: ReactiveControllerHost,
    private context: () => [YpGroupData | undefined, string | undefined]
  ) {
    host.addController(this);
  }

  get loading() {
    return !!this.request;
  }

  hostConnected() {
    this.connected = true;
    if (this.group !== this.context()[0]) this.host.requestUpdate();
  }

  hostDisconnected() {
    this.connected = false;
    if (this.request) {
      this.request.abort();
      this.group = undefined;
      this.request = undefined;
    }
  }

  hostUpdate() {
    if (!this.connected) return;
    const [group, tab] = this.context();
    if (this.group === group && this.tab === tab) return;
    this.request?.abort();
    this.request = undefined;
    this.group = group;
    this.tab = tab;
    this.categories = [];
    this.total = 0;
    this.failed = false;
    if (group?.Categories?.length) void this.load(group, tab);
  }

  retry = () => {
    this.group = undefined;
    this.host.requestUpdate();
  };

  private async load(group: YpGroupData, tab?: string) {
    const request = this.request = new AbortController();
    try {
      const result: YpCategoriesCountInfo = await window.serverApi.getCategoriesCount(
        group.id, tab, request.signal
      );
      const [current, currentTab] = this.context();
      if (request.signal.aborted || group !== current || tab !== currentTab) return;
      if (!Array.isArray(result?.categoriesCount)) {
        this.failed = true;
        return;
      }
      const counts = new Map(result.categoriesCount.map(row => [Number(row.category_id), Number(row.count)]));
      this.total = Number(result.allPostCount) || 0;
      this.categories = (group.Categories ?? []).map(category => ({
        ...category, count: counts.get(category.id) ?? 0,
      }));
    } catch {
      if (!request.signal.aborted) this.failed = true;
    } finally {
      if (this.request === request) {
        this.request = undefined;
        this.host.requestUpdate();
      }
    }
  }
}
