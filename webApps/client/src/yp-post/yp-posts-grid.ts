import { customElement } from "lit/decorators.js";
import { YpPostsList } from "./yp-posts-list.js";

// Keep the SDK tag, sharing filtering, responsive layout and loading states.
@customElement("yp-posts-grid")
export class YpPostsGrid extends YpPostsList {}
