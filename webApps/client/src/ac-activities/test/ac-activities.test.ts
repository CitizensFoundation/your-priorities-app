import { html, fixture, expect, waitUntil } from '@open-wc/testing';

import { AcActivities } from '../ac-activities.js';
import '../ac-activities.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('AcActivities', () => {
  let element: AcActivities;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();

    const activity = {
      id: 1,
      type: 'activity.post.new',
      created_at: new Date().toISOString(),
      domain_id: 2,
      User: YpTestHelpers.getUser(),
      Point: YpTestHelpers.getPoint(),
      Post: YpTestHelpers.getPost(),
    } as AcActivityData;

    const recommendedPost = {
      id: 1,
      location: {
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
        },
      },
    } as YpPostData;

    const activities = [activity, {...activity, id: 2},  {...activity, id: 3}];
    const recommendedPosts = [recommendedPost, recommendedPost];

    fetchMock.get('/api/activities/groups/1', { activities: activities }, YpTestHelpers.fetchMockConfig);
    fetchMock.get('/api/recommendations/groups/1',recommendedPosts, YpTestHelpers.fetchMockConfig);
  });

  beforeEach(async() => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <ac-activities
        collectionId="1"
        collectionType="group">
      </ac-activities>
    `);

    await waitUntil(() => element.gotInitialData, 'The activity feed did not load');
    await element.updateComplete;
  });

  it('keeps a failed deletion in the feed until the requested ID is confirmed', async () => {
    const fetch = window.fetch;
    const messages: string[] = [];
    const toast = (event: Event) => messages.push((event as CustomEvent).detail.text);
    document.addEventListener('yp-open-toast', toast);
    element.activityIdToDelete = 2;
    try {
      const failed = [
        async () => { throw new TypeError('connection lost'); },
        async () => new Response(null, { status: 503 }),
        async () => Response.json({ activityId: 1 }),
        async () => Response.json({ activityId: 2, error: true }),
      ];
      for (const reply of failed) {
        window.fetch = reply;
        await element._reallyDelete();
        expect(element.activities?.map(item => item.id)).to.deep.equal([1, 2, 3]);
        expect(element.activityIdToDelete).to.equal(2);
      }
      expect(messages).to.have.length(failed.length);
      window.fetch = async () => Response.json({ activityId: 2 });
      await element._reallyDelete();
      expect(element.activities?.map(item => item.id)).to.deep.equal([1, 3]);
      expect(element.activityIdToDelete).to.equal(undefined);
    } finally {
      window.fetch = fetch;
      document.removeEventListener('yp-open-toast', toast);
    }
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });

  it('does not reload a page without a cursor', async () => {
    expect(element.activities?.map(item => item.id)).to.deep.equal([1, 2, 3]);
    expect(element._moreToLoad).to.equal(false);
    element.scrollEvent({ last: 2 });
    await element.updateComplete;
    expect(element.activities).to.have.length(3);
  });

  it('ignores a late page from another collection and offers a retry after failure', async () => {
    const original = window.serverApi.getAcActivities;
    let resolve!: (result: unknown) => void;
    const delayed = new Promise(done => { resolve = done; });
    try {
      window.serverApi.getAcActivities = async url => url.endsWith('/4') ? delayed : null;
      element.groupId = 4;
      await element.updateComplete;
      element.groupId = 5;
      await element.updateComplete;
      await waitUntil(() => !!element.shadowRoot?.querySelector('[role=alert]'));
      resolve({ activities: [{ id: 40 }] });
      await delayed;
      window.serverApi.getAcActivities = async () => ({ activities: [{ id: 50 }] });
      element.shadowRoot!.querySelector<HTMLElement>('[role=alert] md-outlined-button')!.click();
      await waitUntil(() => element.activities?.[0]?.id === 50);
      expect(element.activities?.map(item => item.id)).to.deep.equal([50]);
    } finally {
      window.serverApi.getAcActivities = original;
    }
  });

  after(async () => {
    fetchMock.reset();
  });
});