import { html, fixture, expect, aTimeout } from '@open-wc/testing';

import { YpDomain } from '../yp-domain.js';
import '../yp-domain.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpDomain', () => {
  let element: YpDomain;

  before(async () => {
    YpTestHelpers.getFetchMock().get('/api/domains/1', YpTestHelpers.getDomain());
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-domain
        collectionId="1">
      </yp-domain>
    `);
    await aTimeout(100);
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
