import type { YpFileUpload } from '../../yp-file-upload/yp-file-upload.js';
import { html, fixture, expect, aTimeout, waitUntil } from '@open-wc/testing';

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

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
