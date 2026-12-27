import { html, fixture, expect, aTimeout } from '@open-wc/testing';

import { YpPoint } from '../yp-point.js';
import '../yp-point.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpPoint', () => {
  let element: YpPoint;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-point
        .point="${YpTestHelpers.getPoint()}"
      ></yp-point>
    `);
    await aTimeout(100);
  });

  it('retains a draft until the same point is confirmed and reports failed saves', async () => {
    element.editText = 'A safer crossing';
    element.isEditing = true;
    await element.updateComplete;
    const editor = element.$$('#pointContentEditor') as HTMLInputElement;
    editor.value = 'A safer crossing after dark';
    const original = element.point;
    const fetch = window.fetch;
    const messages: string[] = [];
    const toast = (event: Event) => messages.push((event as CustomEvent).detail.text);
    document.addEventListener('yp-open-toast', toast);
    try {
      const failed = [
        async () => new Response(null, { status: 503 }),
        async () => { throw new TypeError('connection lost'); },
        async () => Response.json({ id: original.id + 1 }),
        async () => Response.json({ id: original.id, error: true }),
      ];
      for (const reply of failed) {
        window.fetch = reply;
        await element._saveEdit();
        await element.updateComplete;
        expect(element.point).to.equal(original);
        expect(element.isEditing).to.equal(true);
        expect(element.$$('#pointContentEditor')).to.equal(editor);
        expect(editor.value).to.equal('A safer crossing after dark');
      }
      expect(messages).to.have.length(failed.length);
      window.fetch = async (_, init) => Response.json({
        ...YpTestHelpers.getPoint(), PointRevisions: [JSON.parse(String(init!.body))],
      });
      await element._saveEdit();
      expect(element.isEditing).to.equal(false);
      expect(element.point.latestContent).to.equal('A safer crossing after dark');
    } finally {
      window.fetch = fetch;
      document.removeEventListener('yp-open-toast', toast);
    }
  });

  it('retains an admin comment on failure and deletes a point only after confirmation', async () => {
    element.group = YpTestHelpers.getGroup();
    element.isAdminCommentEditing = true;
    element.editAdminCommentText = 'Under review';
    const deleted: number[] = [];
    element.addEventListener('yp-point-deleted', e => deleted.push((e as CustomEvent).detail.pointId));
    const fetch = window.fetch;
    try {
      window.fetch = async () => new Response(null, { status: 503 });
      await element._saveAdminCommentEdit();
      expect(element.isAdminCommentEditing).to.equal(true);
      await element._reallyDeletePoint();
      expect(deleted).to.be.empty;
      window.fetch = async () => Response.json({ content: 'Under review' });
      await element._saveAdminCommentEdit();
      expect(element.point.public_data?.admin_comment?.text).to.equal('Under review');
      expect(element.isAdminCommentEditing).to.equal(false);
      window.fetch = async () => new Response('OK');
      await element._reallyDeletePoint();
      expect(deleted).to.deep.equal([element.point.id]);
    } finally {
      window.fetch = fetch;
    }
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
