import { html, fixture, expect } from '@open-wc/testing';

import { YpAppDialogs } from '../yp-app-dialogs.js';
import '../yp-app-dialogs.js';
import { YpLogin } from '../../yp-user/yp-login.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpAppDialogs', () => {
  let element: YpAppDialogs;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`<yp-app-dialogs></yp-app-dialogs>`);
  });

  for (const name of ['resetPassword', 'acceptInvite']) {
    it(`keeps ${name} open when the initial session check returns no user`, async () => {
      const opened: string[] = [];
      const loading = element.getDialogAsync<HTMLElement>(name, dialog => opened.push(dialog.id));
      document.dispatchEvent(new CustomEvent('yp-logged-in', { detail: null }));
      await loading;
      expect(opened).to.deep.equal([name]);
      expect(element.loadingDialogOpen).to.equal(false);
    });
  }

  it('cancels a pending dialog when the signed-in user signs out', async () => {
    document.dispatchEvent(new CustomEvent('yp-logged-in', { detail: { id: 21 } }));
    let opened = false;
    const loading = element.getDialogAsync('userEdit', () => { opened = true; });
    document.dispatchEvent(new CustomEvent('yp-logged-in', { detail: null }));
    await loading;
    expect(opened).to.equal(false);
    expect(element.loadingDialogOpen).to.equal(false);
  });

  it('closes wrapped dialogs through their close method', async () => {
    const dialog = await new Promise<YpLogin>((resolve) => {
      element.getDialogAsync('userLogin', resolve);
    });
    let closeCalled = false;

    dialog.close = () => {
      closeCalled = true;
    };

    element.closeDialog('userLogin');

    expect(closeCalled).to.equal(true);
  });
});
