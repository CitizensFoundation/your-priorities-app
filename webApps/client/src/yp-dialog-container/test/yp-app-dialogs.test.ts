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

  function login(id: number | null) {
    document.dispatchEvent(new CustomEvent('yp-logged-in', { detail: id == null ? null : { id } }));
  }

  it('drops a notification requested before logout even when its module loads later', async () => {
    login(21);
    const shown: string[] = [];
    const loading = element.getDialogAsync('notificationToast', () => shown.push('private'));
    login(null);
    await loading;
    expect(shown).to.eql([]);
    expect(element.hasLoggedInUser).to.equal(false);
    expect(element.$$('#notificationToast')).to.equal(null);
  });

  it('only delivers notifications from the current session across rapid account changes', async () => {
    login(21);
    const shown: string[] = [];
    const previous = element.getDialogAsync('notificationToast', () => shown.push('previous'));
    login(22);
    const next = element.getDialogAsync('notificationToast', () => shown.push('next'));
    login(null);
    login(21);
    const current = element.getDialogAsync('notificationToast', () => shown.push('current'));
    await Promise.all([previous, next, current]);
    expect(shown).to.eql(['current']);
  });

  it('keeps notifications independent of ordinary dialogs and same-account login updates', async () => {
    login(21);
    const shown: string[] = [];
    const notification = element.getDialogAsync('notificationToast', () => shown.push('notification'));
    const dialog = element.getDialogAsync('userLogin', () => shown.push('dialog'));
    login(21);
    await Promise.all([notification, dialog]);
    expect(shown).to.have.members(['notification', 'dialog']);
  });

  it('does not deliver pending notifications into a reconnected container', async () => {
    login(21);
    const parent = element.parentElement!;
    const shown: string[] = [];
    const previous = element.getDialogAsync('notificationToast', () => shown.push('previous'));
    element.remove();
    parent.append(element);
    const current = element.getDialogAsync('notificationToast', () => shown.push('current'));
    await Promise.all([previous, current]);
    expect(shown).to.eql(['current']);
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
