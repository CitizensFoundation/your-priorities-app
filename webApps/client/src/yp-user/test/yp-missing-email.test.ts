import { html, fixture, expect, aTimeout } from '@open-wc/testing';

import { YpMissingEmail } from '../yp-missing-email.js';
import '../yp-missing-email.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpMissingEmail', () => {
  let element: YpMissingEmail;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-missing-email></yp-missing-email>
      `);
    element.open(true, 'user@example.test');
    await element.updateComplete;
  });

  it('requires a password to link accounts and resets it on changing the address', async () => {
    const original = window.serverApi.setEmail;
    let requests = 0;
    try {
      window.serverApi.setEmail = async () => { requests++; return { alreadyRegistered: true }; };
      const email = element.shadowRoot!.querySelector('md-outlined-text-field')!;
      email.value = 'other@example.test';
      await element._validateAndSend();
      expect(element.needPassword).to.equal(true);
      expect(element.shadowRoot!.querySelector('#password')).to.exist;
      expect(await element._validateAndSend()).to.equal(false);
      expect(requests).to.equal(1);
      email.value = 'third@example.test';
      email.dispatchEvent(new Event('input'));
      await element.updateComplete;
      expect(element.shadowRoot!.querySelector('#password')).to.equal(null);
      window.serverApi.setEmail = async () => null;
      expect(await element._validateAndSend()).to.equal(false);
      expect(element.emailErrorMessage).to.be.a('string');
      expect(email.value).to.equal('third@example.test');
    } finally {
      window.serverApi.setEmail = original;
    }
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
