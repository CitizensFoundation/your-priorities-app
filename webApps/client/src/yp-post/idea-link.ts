import type { ShareMenuShareEvent } from "share-menu/share-menu.js";
import { YpNavHelpers } from "../common/YpNavHelpers.js";

export function ideaHref(post: YpPostData) {
  const config = post?.Group?.configuration;
  if (!post || config?.disablePostPageLink) return undefined;
  if (!config?.resourceLibraryLinkMode) return "/post/" + post.id;
  const href = post.description?.trim();
  if (!href) return undefined;
  try {
    const url = new URL(href, document.baseURI);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function openIdea(post: YpPostData, event: MouseEvent, mini: boolean) {
  if (event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey ||
      event.shiftKey || event.altKey || !ideaHref(post)) return;
  if (post.Group.configuration?.resourceLibraryLinkMode) return;
  event.preventDefault();
  if (!mini) window.appGlobals.cache.cachedPostItem = post;
  YpNavHelpers.goToPost(post.id);
}

export function shareIdea(event: Event, { id, name }: YpPostData, image?: string, header = false) {
  event.preventDefault();
  event.stopPropagation();
  const url = new URL("/post/" + id, window.location.origin).href;
  window.appGlobals.activity(header ? "postShareHeaderOpen" : "postShareCardOpen", undefined, id);
  window.appDialogs.getDialogAsync("shareDialog", (dialog: YpShareDialogData) => {
    dialog.open(url, name, image || "", ({ detail }: ShareMenuShareEvent) => {
      window.appGlobals.activity("postShared", detail.target ?? detail.origin, id);
    });
  });
}
