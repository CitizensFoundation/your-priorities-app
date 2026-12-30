import { html, fixture, expect, waitUntil } from '@open-wc/testing';

import { YpPointCommentList } from '../yp-point-comment-list.js';
import '../yp-point-comment-list.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpPointCommentList', () => {
  let element: YpPointCommentList;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();

    fetchMock.get('/api/points/1/commentsCount', { count: 1 });
    fetchMock.get('/api/points/1/comments', [YpTestHelpers.getPoint()]);
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-point-comment-list .point=${YpTestHelpers.getPoint()}></yp-point-comment-list>
    `);
    await waitUntil(() => element.commentsCount === 1, 'Comments did not load');
  });

  it('loads the thread only when opened and ignores the old thread after a switch', async () => {
    const original = window.serverApi.getComments;
    try {
      expect(element.comments).to.deep.equal([]);
      let finish!: (value: YpPointData[]) => void;
      const first = new Promise<YpPointData[]>(resolve => { finish = resolve; });
      window.serverApi.getComments = async (_type, id) => id === 1 ? first : [{ id: 8 }];
      fetchMock.get('/api/points/2/commentsCount', { count: 1 });
      element.open = true;
      await element.updateComplete;
      element.point = { ...YpTestHelpers.getPoint(), id: 2 };
      await waitUntil(() => element.comments?.[0]?.id === 8);
      finish([YpTestHelpers.getPoint()]);
      await first;
      await new Promise(resolve => requestAnimationFrame(resolve));
      expect(element.comments?.[0]?.id).to.equal(8);
    } finally {
      window.serverApi.getComments = original;
    }
  });

  for (const resolveWhileDetached of [true, false]) {
    it(`resumes an open thread when the first reply arrives ${resolveWhileDetached ? 'before' : 'after'} reconnection`, async () => {
      const original = window.serverApi.getComments;
      const requests: Array<(comments: YpPointData[]) => void> = [];
      window.serverApi.getComments = () => new Promise(resolve => requests.push(resolve));
      const parent = element.parentElement!;
      try {
        element.open = true;
        await element.updateComplete;
        expect(requests).to.have.length(1);
        element.remove();
        if (resolveWhileDetached) requests[0]([YpTestHelpers.getPoint()]);
        await new Promise(resolve => requestAnimationFrame(resolve));
        expect(element.loadingList).to.equal(false);
        parent.append(element);
        await waitUntil(() => requests.length === 2);
        requests[1]([{ ...YpTestHelpers.getPoint(), id: 7 }]);
        await waitUntil(() => !element.loadingList && element.comments?.[0]?.id === 7);
        if (!resolveWhileDetached) requests[0]([YpTestHelpers.getPoint()]);
        await new Promise(resolve => requestAnimationFrame(resolve));
        expect(element.comments?.map(comment => comment.id)).to.eql([7]);

        // A fully loaded cached view needs no additional request.
        element.remove();
        parent.append(element);
        await element.updateComplete;
        expect(requests).to.have.length(2);
      } finally {
        window.serverApi.getComments = original;
      }
    });
  }

  it('resumes just the current count if a collapsed thread changes while detached', async () => {
    const originalCount = window.serverApi.getCommentsCount;
    const originalList = window.serverApi.getComments;
    const parent = element.parentElement!;
    const counts: string[] = [];
    let lists = 0;
    let finish!: (value: { count: number }) => void;
    try {
      window.serverApi.getComments = async () => { ++lists; return []; };
      window.serverApi.getCommentsCount = async (type, id) => {
        counts.push(`${type}/${id}`);
        if (id === 17) return new Promise(resolve => { finish = resolve; });
        return { count: 5 };
      };
      element.point = undefined;
      element.image = { id: 17 } as YpImageData;
      await element.updateComplete;
      element.remove();
      element.image = { id: 18 } as YpImageData;
      await element.updateComplete;
      expect(counts).to.eql(['images/17']);
      parent.append(element);
      await waitUntil(() => element.commentsCount === 5 && !element.loadingList);
      finish({ count: 9 });
      await new Promise(resolve => requestAnimationFrame(resolve));
      expect(element.commentsCount).to.equal(5);
      expect(counts).to.eql(['images/17', 'images/18']);
      expect(lists).to.equal(0);
    } finally {
      window.serverApi.getCommentsCount = originalCount;
      window.serverApi.getComments = originalList;
    }
  });

  it('can retry a failed comment count', async () => {
    fetchMock.get('/api/points/3/commentsCount', null);
    element.point = { ...YpTestHelpers.getPoint(), id: 3 };
    await waitUntil(() => !!element.shadowRoot!.querySelector('[role=alert]'));
    fetchMock.get('/api/points/3/commentsCount', { count: 7 });
    element.shadowRoot!.querySelector<HTMLElement>('[role=alert] md-text-button')!.click();
    await waitUntil(() => element.commentsCount === 7);
    expect(element.shadowRoot!.querySelector('[role=alert]')).to.equal(null);
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
