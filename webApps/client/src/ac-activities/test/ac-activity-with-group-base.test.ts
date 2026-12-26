import { html, fixture, expect } from '@open-wc/testing';

import { AcActivityWithGroupBase } from '../ac-activity-with-group-base.js';
customElements.define('test-activity-with-group', class extends AcActivityWithGroupBase {});
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('AcActivityWithGroupBase', () => {
  let element: AcActivityWithGroupBase;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {

    const activity = {
      type: 'LEXO',
      created_at: new Date().toISOString(),
      domain_id: 2,
      Group: YpTestHelpers.getGroup(),
      Point: YpTestHelpers.getPoint(),
      Post: YpTestHelpers.getPost(),
      User: YpTestHelpers.getUser(),
  } as AcActivityData

    element = await fixture(html`
      <test-activity-with-group .activity=${activity}></test-activity-with-group>
    `);
  });

  it('shows a group header only outside group and post views', () => {
    expect(element.hasGroupHeader).to.equal(true);
    element.postId = 1;
    expect(element.hasGroupHeader).to.equal(false);
    expect(element.groupTitle).to.equal(element.activity.Group!.name);
    element.groupId = 1;
    expect(element.groupTitle).to.equal('');
  });
});
