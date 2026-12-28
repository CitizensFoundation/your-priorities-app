import type { YpFileUpload } from '../../yp-file-upload/yp-file-upload.js';
import { html, fixture, expect, aTimeout, waitUntil } from '@open-wc/testing';

import { votePending } from '../endorsement.js';
import { YpPostEdit } from '../yp-post-edit.js';
import '../yp-post-edit.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpPostEdit', () => {
  let element: YpPostEdit;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-post-edit
        .group="${YpTestHelpers.getGroup()}"
        .post="${YpTestHelpers.getPost()}"
      ></yp-post-edit>
    `);
    await aTimeout(100);
    element.open(true, {})
  });

  for (const kind of ['video', 'audio'] as const) {
    it(`invalidates a superseded ${kind} immediately and blocks saving through the replacement upload`, async () => {
      const group = YpTestHelpers.getGroup();
      group.configuration.allowPostAudioUploads = group.configuration.allowPostVideoUploads = true;
      element.group = group;
      await element.updateComplete;
      const upload = element.$$('#' + kind + 'FileUpload') as YpFileUpload;
      const file = () => new File(['recording'], 'recording.mp4', { type: kind + '/mp4' }) as YpUploadFileData;
      const id = () => kind === 'video' ? element.uploadedVideoId : element.uploadedAudioId;
      const original = window.serverApi.createPresignUrl;
      let finish!: (result: null) => void;
      const confirmed = (recording: YpUploadFileData, mediaId: number) => {
        recording.complete = true;
        upload.files = [recording];
        upload.fire('success', { [kind + 'Id']: mediaId });
      };
      try {
        confirmed(file(), 51);
        expect(id()).to.equal(51);
        upload._fileChange({ target: { files: [] } });
        expect(id()).to.equal(51);
        window.serverApi.createPresignUrl = () => new Promise(resolve => { finish = resolve; });
        upload.addEventListener('error', event => event.stopPropagation());
        const replacement = file();
        if (kind === 'video') upload._fileChange({ target: { files: [replacement] } });
        else upload._dataFromMediaRecorder(replacement);
        expect(id()).to.equal(undefined);
        await element.updateComplete;
        const save = element.$$('.primarySaveButton md-filled-button') as HTMLButtonElement;
        expect(save.disabled).to.equal(true);
        let submissions = 0;
        element.submit = async () => { submissions++; };
        await element.customSubmit();
        expect(submissions).to.equal(0);
        finish(null);
        await waitUntil(() => replacement.error && !save.disabled);
        expect(id()).to.equal(undefined);
        expect(element.selectedCoverMediaType).not.to.equal(kind);
        confirmed(file(), 52);
        expect(id()).to.equal(52);
        upload.clear();
        expect(id()).to.equal(undefined);
        expect(element.selectedCoverMediaType).not.to.equal(kind);
      } finally {
        window.serverApi.createPresignUrl = original;
      }
    });
  }

  it('counts overlapping files until each completes, fails or is cancelled', async () => {
    const group = YpTestHelpers.getGroup();
    group.configuration.attachmentsEnabled = true;
    element.group = group;
    await element.updateComplete;
    const image = element.$$('#imageFileUpload') as YpFileUpload;
    const attachment = element.$$('#attachmentFileUpload') as YpFileUpload;
    const save = element.$$('.primarySaveButton md-filled-button') as HTMLButtonElement;
    const presign = window.serverApi.createPresignUrl;
    const request = window.XMLHttpRequest;
    try {
      image.addEventListener('error', event => event.stopPropagation(), { once: true });
      window.serverApi.createPresignUrl = async () => ({ presignedUrl: '/upload/plan.pdf' });
      window.XMLHttpRequest = class extends XMLHttpRequest {
        override open() {}
        override send() {}
        override abort() { this.dispatchEvent(new Event('abort')); }
      };
      const first = new File(['first'], 'a.png', { type: 'image/png' }) as YpUploadFileData;
      const second = new File(['second'], 'b.png', { type: 'image/png' }) as YpUploadFileData;
      const pdf = new File(['document'], 'plan.pdf', { type: 'application/pdf' }) as YpUploadFileData;
      image._fileChange({ target: { files: [first] } });
      image._fileChange({ target: { files: [second] } });
      attachment._fileChange({ target: { files: [pdf] } });
      await element.updateComplete;
      expect(save.disabled).to.equal(true);
      attachment.cancel(pdf);
      first.xhr!.dispatchEvent(new Event('error'));
      await waitUntil(() => first.error);
      await element.updateComplete;
      expect(save.disabled).to.equal(true);
      image.cancel(second);
      await element.updateComplete;
      expect(save.disabled).to.equal(false);
    } finally {
      window.XMLHttpRequest = request;
      window.serverApi.createPresignUrl = presign;
    }
  });

  it('releases the author vote after failed checks and form writes without locking edits or unlimited groups', async () => {
    const group = YpTestHelpers.getGroup();
    group.configuration.maxNumberOfGroupVotes = "1";
    element.group = group;
    element.new = true;
    await element.updateComplete;
    const user = window.appUser;
    const api = window.serverApi;
    const original = { user: user.user, getBrowserFingerprintData: user.getBrowserFingerprintData };
    const requests = { isloggedin: api.isloggedin, getGroupConfiguration: api.getGroupConfiguration };
    const owner = { ...YpTestHelpers.getUser(), Endorsements: [] };
    const busy = () => votePending(owner.id, undefined, group.id);
    const reservations: boolean[] = [];
    try {
      user.user = owner;
      user.getBrowserFingerprintData = async () => ({});
      api.isloggedin = async () => owner;
      api.getGroupConfiguration = async () => { throw new Error("Offline"); };
      const form = element.formElement!;
      form.submit = async () => {
        reservations.push(busy());
        if (reservations.length === 1) throw new Error("Disconnected");
        return false;
      };
      await element.submit(false);
      expect(reservations).to.eql([]);
      expect(busy()).to.be.false;
      expect(element.submitDisabled).to.be.false;

      api.getGroupConfiguration = async () => group.configuration;
      for (const count of [1, 2]) {
        await element.submit(false);
        expect(reservations).to.have.length(count);
        expect(busy()).to.be.false;
        expect(element.submitDisabled).to.be.false;
      }
      element.new = false;
      await element.submit(false);
      element.new = true;
      group.configuration.maxNumberOfGroupVotes = "0";
      await element.submit(false);
      expect(reservations).to.eql([true, true, false, false]);

      group.configuration.maxNumberOfGroupVotes = 1;
      api.isloggedin = async () => {
        user.user = { ...owner, id: owner.id + 1 };
        return owner;
      };
      await element.submit(false);
      expect(reservations).to.have.length(4);
      expect(busy()).to.be.false;
      expect(element.submitDisabled).to.be.false;
    } finally {
      Object.assign(user, original);
      Object.assign(api, requests);
    }
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
