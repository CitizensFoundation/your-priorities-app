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

  const at = (id: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, id)).toISOString();
  const page = (newest: number, count = 20) => ({
    activities: Array.from({ length: count }, (_, i) =>
      ({ ...element.activities![0], id: newest - i, created_at: at(newest - i) })),
    oldestProcessedActivityAt: at(newest - count + 1),
  });

  it('makes the remaining stories reachable when the first refresh fills an empty feed', async () => {
    const original = window.serverApi.getAcActivities;
    const pages = [page(25), page(5, 5)];
    const urls: string[] = [];
    try {
      element.activities = [];
      element.latestProcessedActivityAt = undefined;
      window.serverApi.getAcActivities = async url => {
        urls.push(url);
        return pages.shift();
      };
      await element.loadNewData();
      expect(element.oldestProcessedActivityAt).to.equal(at(6));
      await element._loadMoreData();
      expect(urls).to.eql(['/api/activities/groups/1', '/api/activities/groups/1?beforeDate=' + encodeURIComponent(at(6))]);
      expect(element.activities.map(item => item.id)).to.eql(Array.from({ length: 25 }, (_, i) => 25 - i));
    } finally {
      window.serverApi.getAcActivities = original;
    }
  });

  it('fills the refresh gap newest first while preserving the historical page cursor', async () => {
    const original = window.serverApi.getAcActivities;
    const urls: string[] = [];
    const base = '/api/activities/groups/1?';
    try {
      element.activities = page(40).activities;
      element.latestProcessedActivityAt = at(40);
      element.oldestProcessedActivityAt = at(21);
      element._moreToLoad = true;
      const pages = [page(85), page(65), page(45), page(87, 2), page(20)];
      window.serverApi.getAcActivities = async url => {
        urls.push(url);
        return pages.shift();
      };
      await element.loadNewData();
      expect(element.activities.map(item => item.id)).to.eql(Array.from({ length: 65 }, (_, i) => 85 - i));
      expect(element.latestProcessedActivityAt).to.equal(at(85));
      expect(element.oldestProcessedActivityAt).to.equal(at(21));
      expect(element._moreToLoad).to.be.true;
      await element.loadNewData();
      await element._loadMoreData();
      expect(urls).to.eql([
        base + 'afterDate=' + encodeURIComponent(at(40)),
        base + 'beforeDate=' + encodeURIComponent(at(66)),
        base + 'beforeDate=' + encodeURIComponent(at(46)),
        base + 'afterDate=' + encodeURIComponent(at(85)),
        base + 'beforeDate=' + encodeURIComponent(at(21)),
      ]);
      expect(element.activities.map(item => item.id)).to.eql(Array.from({ length: 87 }, (_, i) => 87 - i));
    } finally {
      window.serverApi.getAcActivities = original;
    }
  });

  for (const failure of ['network error', 'repeated cursor']) {
    it(`retries the entire refresh after a ${failure} midway through the gap`, async () => {
      const original = window.serverApi.getAcActivities;
      const urls: string[] = [];
      try {
        element.activities = page(40, 3).activities;
        element.latestProcessedActivityAt = at(40);
        const pages = [page(65), failure === 'network error' ? null : page(65), page(66), page(46)];
        window.serverApi.getAcActivities = async url => {
          urls.push(url);
          return pages.shift();
        };
        await element.loadNewData();
        await element.updateComplete;
        expect(element.latestProcessedActivityAt).to.equal(at(40));
        expect(element.activities.map(item => item.id)).to.eql([40, 39, 38]);
        expect(urls).to.have.length(2);
        element.$$('[role=alert] md-outlined-button')!.click();
        await waitUntil(() => element.latestProcessedActivityAt === at(66));
        expect(element.activities.map(item => item.id)).to.eql(Array.from({ length: 29 }, (_, i) => 66 - i));
        expect(urls[2]).to.equal(urls[0]);
        expect(element.$$('[role=alert]')).not.to.exist;
      } finally {
        window.serverApi.getAcActivities = original;
      }
    });
  }

  it('ignores the continuation of a refresh superseded by a newer one', async () => {
    const original = window.serverApi.getAcActivities;
    let resolve!: (response: unknown) => void;
    const delayed = new Promise(done => { resolve = done; });
    let requests = 0;
    try {
      element.activities = page(40, 3).activities;
      element.latestProcessedActivityAt = at(40);
      window.serverApi.getAcActivities = async url => {
        requests++;
        if (url.includes('beforeDate=')) return delayed;
        return requests === 1 ? page(65) : page(42, 2);
      };
      const first = element.loadNewData();
      await waitUntil(() => requests === 2);
      await element.loadNewData();
      resolve(page(45));
      await first;
      expect(requests).to.equal(3);
      expect(element.activities.map(item => item.id)).to.eql([42, 41, 40, 39, 38]);
      expect(element.latestProcessedActivityAt).to.equal(at(42));
    } finally {
      resolve(null);
      window.serverApi.getAcActivities = original;
    }
  });

  it('keeps the initial page while cached and fills a short feed on return', async () => {
    const original = window.serverApi.getAcActivities;
    const parent = element.parentNode!;
    const urls: string[] = [];
    let resolve!: (result: unknown) => void;
    const delayed = new Promise(done => { resolve = done; });
    try {
      const first = element.activities![0];
      const cursor = '2026-12-01T09:00:00Z';
      window.serverApi.getAcActivities = url => {
        urls.push(url);
        return urls.length === 1 ? delayed : Promise.resolve({ activities: [{ ...first, id: 4 }] });
      };
      element._groupIdChanged();
      element.remove();
      resolve({ activities: [first], oldestProcessedActivityAt: cursor });
      await delayed;
      await element.updateComplete;
      expect(urls).to.deep.equal(['/api/activities/groups/1']);
      parent.appendChild(element);
      await waitUntil(() => element.activities?.length === 2);
      expect(element.gotInitialData).to.equal(true);
      expect(element.activities?.map(row => row.id)).to.deep.equal([1, 4]);
      expect(urls).to.deep.equal(['/api/activities/groups/1',
        '/api/activities/groups/1?beforeDate=' + encodeURIComponent(cursor)]);
    } finally {
      window.serverApi.getAcActivities = original;
      if (!element.isConnected) parent.appendChild(element);
    }
  });

  for (const failure of [false, true]) {
    it(`preserves a cached pagination ${failure ? 'failure and its retry cursor' : 'result without refetching'}`, async () => {
      const original = window.serverApi.getAcActivities;
      const parent = element.parentNode!;
      const urls: string[] = [];
      const cursor = '2026-12-02T12:00:00+00:00';
      const page = { activities: [{ ...element.activities![0], id: 4 }] };
      try {
        window.serverApi.getAcActivities = async url => {
          urls.push(url);
          if (failure && urls.length === 1) throw new Error('Interrupted');
          return page;
        };
        element.oldestProcessedActivityAt = cursor;
        element._moreToLoad = true;
        const loading = element._loadMoreData();
        element.remove();
        await loading;
        parent.appendChild(element);
        await element.updateComplete;
        if (failure) {
          expect(element.activities?.map(row => row.id)).to.deep.equal([1, 2, 3]);
          const retry = element.shadowRoot!.querySelector<HTMLElement>('[role=alert] md-outlined-button');
          expect(retry).to.exist;
          retry!.click();
        }
        await waitUntil(() => element.activities?.length === 4);
        expect(element.activities?.map(row => row.id)).to.deep.equal([1, 2, 3, 4]);
        const url = '/api/activities/groups/1?beforeDate=' + encodeURIComponent(cursor);
        expect(urls).to.deep.equal(failure ? [url, url] : [url]);
      } finally {
        window.serverApi.getAcActivities = original;
        if (!element.isConnected) parent.appendChild(element);
      }
    });
  }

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
