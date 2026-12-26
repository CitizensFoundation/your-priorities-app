import { proxyStats } from "../shared/CollectionAnalytics.js";

export class PostAnalyticsController {
  static readonly proxy = proxyStats("post");
}
