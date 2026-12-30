import { html, fixture, expect, aTimeout } from '@open-wc/testing';

import { YpPostHeader } from '../yp-post-header.js';
import '../yp-post-header.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpPostHeader', () => {
  let element: YpPostHeader;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-post-header
        .post="${YpTestHelpers.getPost()}"
      ></yp-post-header>
    `);
    await aTimeout(100);
  });

  it('passes the a11y audit', async () => {
    expect(element.shadowRoot!.querySelector('h1 yp-magic-text')).to.be.instanceOf(customElements.get('yp-magic-text')!);
    await expect(element).shadowDom.to.be.accessible();
  });

});
