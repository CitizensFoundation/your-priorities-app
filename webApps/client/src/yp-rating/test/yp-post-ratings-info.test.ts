import { html, fixture, expect, aTimeout } from '@open-wc/testing';

import { YpPostRatingsInfo } from '../yp-post-ratings-info.js';
import '../yp-post-ratings-info.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';


describe('YpPostRatingsInfo', () => {
  let element: YpPostRatingsInfo;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    const post = {
      id: 1,
      location:{
        latitude: 2,
        longitude: 3,
      },
      name: 'Robert',
      group_id: 1,
      description: 'Post-Test',
      counter_endorsements_up: 2,
      counter_endorsements_down: 4,
      counter_points: 5,
      Group: {
        id: 1,
        name: 'Alex',
        community_id: 1,
        counter_points: 1,
        counter_users: 2,
        counter_posts: 1,
        configuration: {
          makeMapViewDefault: false,
          customRatings: [{
            emoji: 'smiley',
            numberOf: 0,
            averageRating: 1,
            count: 2
          }]
        }
      }
    } as YpPostData;

    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-post-ratings-info
        .post="${post}"
      ></yp-post-ratings-info>
    `);
    await aTimeout(100);
  });

  it('drops a deferred ratings request when the route or idea changes', async () => {
    const original = window.appDialogs;
    const loggedIn = window.appUser.loggedIn;
    const route = location.href;
    let show!: () => void;
    let opened = 0;
    try {
      window.appUser.loggedIn = () => true;
      window.appDialogs = {
        getRatingsDialogAsync(callback: (dialog: { open(): void }) => void) {
          show = () => callback({ open() { opened++; } });
        },
      } as unknown as typeof original;
      element.openRatingsDialog({ route, postId: 1 });
      history.replaceState(null, '', '/post/9');
      show();
      history.replaceState(null, '', route);
      element.openRatingsDialog({ route, postId: 1 });
      element.post = { ...element.post!, id: 9 };
      show();
      expect(opened).to.equal(0);
    } finally {
      history.replaceState(null, '', route);
      window.appUser.loggedIn = loggedIn;
      window.appDialogs = original;
    }
  });

  for (const change of ['layout', 'route', 'account']) {
    it(`scopes replacement rating refreshes to the original route and account when the ${change} changes`, async () => {
      const original = window.appDialogs;
      const { user, loggedIn } = window.appUser;
      const route = location.href;
      let onChange!: () => void;
      try {
        window.appUser.user = { id: 7 } as YpUserData;
        window.appUser.loggedIn = () => true;
        window.appDialogs = {
          getRatingsDialogAsync(callback: (dialog: { open(post: YpPostData, refresh: () => void): void }) => void) {
            callback({ open(_, refresh) { onChange = refresh; } });
          },
        } as unknown as typeof original;
        element.openRatingsDialog();
        element.remove();
        if (change === 'route') history.replaceState(null, '', '/group/2');
        if (change === 'account') window.appUser.user = { id: 8 } as YpUserData;
        const list = await fixture(html`<div>
          <yp-post-ratings-info .post=${{ ...element.post! }}></yp-post-ratings-info>
          <yp-post-ratings-info .post=${{ ...element.post!, id: 2 }}></yp-post-ratings-info>
        </div>`);
        const refreshed: number[] = [];
        list.addEventListener('refresh', event => refreshed.push((event as CustomEvent).detail.id));
        onChange();
        expect(refreshed).to.eql(change === 'layout' ? [1] : []);
      } finally {
        history.replaceState(null, '', route);
        window.appUser.user = user;
        window.appUser.loggedIn = loggedIn;
        window.appDialogs = original;
      }
    });
  }

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
