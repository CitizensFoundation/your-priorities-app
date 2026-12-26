import { html, fixture, expect, waitUntil } from '@open-wc/testing';

import { GroupTabTypes, YpGroup } from '../yp-group.js';
import '../yp-group.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';


describe('YpGroup', () => {
  let element: YpGroup;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();

    fetchMock.get('/api/groups/1',YpTestHelpers.getGroupResults(), YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/pages',[], YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/checkNonOpenPosts', {
      hasNonOpenPosts: true,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/categories_count/open', {
      categoriesCount: [],
      allPostCount: 0,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/categories_count/in_progress', {
      categoriesCount: [],
      allPostCount: 23,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/categories_count/successful', {
      categoriesCount: [],
      allPostCount: 0,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/categories_count/failed', {
      categoriesCount: [],
      allPostCount: 231,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/posts/newest/null/open?offset=0', {
      posts: [],
      totalPostsCount: 0,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/posts/newest/null/in_progress?offset=0', {
      posts: [],
      totalPostsCount: 23,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/posts/newest/null/successful?offset=0', {
      posts: [],
      totalPostsCount: 0,
    }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/groups/1/posts/newest/null/failed?offset=0', {
      posts: [],
      totalPostsCount: 231,
    }, YpTestHelpers.fetchMockConfig);

  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-group
        collectionId="1">
      </yp-group>
    `);
    await waitUntil(() => element._hasLoadedAllTabPostCounts(), 'Post status counts did not load');
    await element.updateComplete;
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });

  it('selects the first non-empty post status tab when open is empty', async () => {
    expect(element.tabCounters.in_progress).to.equal(23);

    expect(element.selectedGroupTab).to.equal(GroupTabTypes.InProgress);
  });

  it('does not move back to the default status after a user selects an empty tab', async () => {
    expect(element.tabCounters.in_progress).to.equal(23);
    expect(element.selectedGroupTab).to.equal(GroupTabTypes.InProgress);

    element.userSelectedPostStatusTab = true;
    element.selectedGroupTab = GroupTabTypes.Open;
    element._setupOpenTab();

    expect(element.selectedGroupTab).to.equal(GroupTabTypes.Open);
  });

  it('loads tab post counts after cached group refresh detects non-open posts', async () => {
    let didLoadTabPostCounts = false;
    element.collection = YpTestHelpers.getGroup();
    element.hasNonOpenPosts = false;
    element._loadTabPostCounts = async () => {
      didLoadTabPostCounts = true;
    };

    await element.refresh();
    await waitUntil(() => didLoadTabPostCounts, 'Cached group did not request counts');

    expect(didLoadTabPostCounts).to.equal(true);
  });
});
