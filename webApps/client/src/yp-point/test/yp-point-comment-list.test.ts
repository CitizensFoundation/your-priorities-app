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
