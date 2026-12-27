import { YpCodeBase } from '../common/YpCodeBaseclass.js';

export interface YpCurrentPostListRequest {
  urlWithoutOffset: string;
  randomSeed?: number;
  nextOffset?: number;
}

export class YpCache extends YpCodeBase {
  cachedActivityItem: AcActivityData | undefined;

  cachedPostItem: YpPostData | undefined;

  backToDomainCommunityItems: Record<number, YpCommunityData | undefined> = {};

  backToFolderCommunityItems: Record<number, YpCommunityData | undefined> = {};

  backToCommunityGroupItems: Record<number, YpGroupData | undefined> = {};

  communityItemsCache: Record<number, YpCommunityData> = {};

  groupItemsCache: Record<number, YpGroupData> = {};

  postItemsCache: Record<number, YpPostData> = {};

  currentPostListForGroup: Record<number, Array<YpPostData>> = {};

  currentPostListRequestForGroup: Record<number, YpCurrentPostListRequest> = {};

  postCountsForGroup: Record<number, number> = {};

  setPostCountsForGroup(groupId: number, postCount: number) {
    this.postCountsForGroup[groupId] = postCount;
  }

  getPostCountsForGroup(groupId: number) {
    return this.postCountsForGroup[groupId];
  }

  setCurrentPostListForGroup(
    groupId: number,
    posts: Array<YpPostData>,
    request?: YpCurrentPostListRequest
  ) {
    this.currentPostListForGroup[groupId] = posts;
    if (request) {
      this.currentPostListRequestForGroup[groupId] = request;
    } else {
      delete this.currentPostListRequestForGroup[groupId];
    }
  }

  getCurrentPostListRequestForGroup(groupId: number) {
    return this.currentPostListRequestForGroup[groupId];
  }

  getPostPositionInTheGroupList(groupId: number, postId: number) {
    const posts = this.currentPostListForGroup[groupId];
    if (posts) {
      for (let i = 0; i < posts.length; i++) {
        if (posts[i].id === postId) {
          return i;
        }
      }
    }
    return -1;
  }

  getPreviousPostInGroupList(groupId: number, postId: number) {
    const posts = this.currentPostListForGroup[groupId];
    if (posts) {
      for (let i = 0; i < posts.length; i++) {
        if (posts[i].id === postId) {
          if (i > 0) {
            return posts[i - 1];
          }
        }
      }
    }
    return undefined;
  }

  getNextPostInGroupList(groupId: number, postId: number) {
    const posts = this.currentPostListForGroup[groupId];
    if (posts) {
      for (let i = 0; i < posts.length; i++) {
        if (posts[i].id === postId) {
          if (i < posts.length - 1) {
            return posts[i + 1];
          }
        }
      }
    }
    return undefined
  }

  autoTranslateCache: Record<string, string[] | string> = {};

  // An edited post can retain its ID. Only reuse a response for the same
  // original text, and bound retained content while scrolling long feeds.
  private translations = new Map<string, { source: string; text: string }>();

  textTranslation(key: string, source: string) {
    const item = this.translations.get(key);
    return item?.source === source ? item.text : undefined;
  }

  rememberTranslation(key: string, source: string, text: string) {
    this.translations.delete(key);
    if (this.translations.size >= 200) {
      this.translations.delete(this.translations.keys().next().value!);
    }
    this.translations.set(key, { source, text });
  }

  addPostsToCacheLater(posts: Array<YpPostData>) {
    const laterTimeoutMs = Math.floor(Math.random() * 500) + 250;
    setTimeout(() => {
      this.addPostsToCache(posts);
    }, laterTimeoutMs);
  }

  addPostsToCache(posts: Array<YpPostData>) {
    if (posts) {
      for (let i = 0; i < posts.length; i++) {
        if (!this.postItemsCache[posts[i].id]) {
          this.postItemsCache[posts[i].id] = posts[i];
        }
      }
    } else {
      console.error('No posts for cache');
    }
  }

  getPostFromCache(postId: number) {
    return this.postItemsCache[postId];
  }

  updatePostInCache(post: YpPostData) {
    this.postItemsCache[post.id] = post;
    if (this.cachedPostItem?.id === post.id) this.cachedPostItem = post;
    // Detail pagination checks the list and request identities before merging.
    const groupId = post.group_id ?? post.Group?.id;
    const index = this.getPostPositionInTheGroupList(groupId, post.id);
    if (index !== -1) this.currentPostListForGroup[groupId][index] = post;
  }
}
