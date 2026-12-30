import { html, fixture, expect, aTimeout } from '@open-wc/testing';

import { YpForgotPassword } from '../yp-forgot-password.js';
import '../yp-forgot-password.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpForgotPassword', () => {
  let element: YpForgotPassword;

  before(async () => {
    YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-forgot-password></yp-forgot-password>
      `);
    await aTimeout(100);
    element.open({ email: "person@example.test" });
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
