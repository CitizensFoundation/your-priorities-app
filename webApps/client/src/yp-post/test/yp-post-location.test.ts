import { html, fixture, expect, aTimeout, waitUntil } from '@open-wc/testing';

import { YpPostLocation } from '../yp-post-location.js';
import '../yp-post-location.js';
import { YpTestHelpers } from '../../common/test/setup-app.js';

describe('YpPostLocation', () => {
  let element: YpPostLocation;
  let fetchMock: any;

  before(async () => {
    fetchMock = YpTestHelpers.getFetchMock();
    await YpTestHelpers.setupApp();
  });

  beforeEach(async () => {
    element = await fixture(html`
      ${YpTestHelpers.renderCommonHeader()}
      <yp-post-location
        .group="${YpTestHelpers.getGroup()}"
        .post="${YpTestHelpers.getPost()}"
      ></yp-post-location>
    `);
    await aTimeout(100);
  });

  it('moves one map pin and detaches it on removal or an external reset', async () => {
    // Exercise the installed map and marker elements with a local Maps API.
    const loader = customElements.get('lit-google-maps-api')!.prototype;
    const loadLibrary = loader.loadLibrary;
    const google = Object.getOwnPropertyDescriptor(window, 'google');
    const key = window.appGlobals.googleMapsApiKey;
    const pins = new Set<Pin>();
    const cleared: Pin[] = [];
    class Point {
      constructor(public lat: number, public lng: number) {}
    }
    class Pin {
      position: Point;
      constructor(options: { position: Point }) {
        this.position = options.position;
        pins.add(this);
      }
      setZIndex() {}
      setLabel() {}
      setPosition(position: Point) { this.position = position; }
      setMap(map: unknown) { if (map === null) pins.delete(this); }
    }
    try {
      loader.loadLibrary = () => {};
      Object.defineProperty(window, 'google', { configurable: true, value: { maps: {
        Map: class { setCenter() {} setZoom() {} },
        Marker: Pin,
        LatLng: Point,
        LatLngBounds: class {
          point?: Point;
          extend(point: Point) { this.point = point; }
          getCenter() { return this.point; }
        },
        event: { clearInstanceListeners(pin: Pin) { cleared.push(pin); } },
      } } });
      window.appGlobals.googleMapsApiKey = 'fixture';
      element.location = { latitude: 10, longitude: 20 };
      await element.updateComplete;
      const map = element.$$('#map') as HTMLElement & { initGMap(): void; updateComplete: Promise<boolean> };
      await map.updateComplete;
      Object.assign(map.shadowRoot!.querySelector('#api')!, { libraryLoaded: true });
      map.initGMap();
      await waitUntil(() => pins.size === 1);
      const [first] = pins;
      const marker = () => element.$$('lit-google-map-marker');
      const original = marker();
      element.location = { latitude: 0, longitude: -10 };
      await element.updateComplete;
      expect(marker()).to.equal(original);
      await waitUntil(() => first.position.lat === 0 && first.position.lng === -10);
      expect([...pins]).to.eql([first]);
      element.$$('#removePosition')!.click();
      await element.updateComplete;
      expect(marker()).to.be.null;
      expect(pins.size).to.equal(0);
      expect(cleared).to.eql([first]);
      element.location = { latitude: 42, longitude: 0 };
      await element.updateComplete;
      await waitUntil(() => pins.size === 1);
      element.location = undefined;
      await element.updateComplete;
      expect(pins.size).to.equal(0);
      expect(cleared).to.have.length(2);
    } finally {
      window.appGlobals.googleMapsApiKey = key;
      loader.loadLibrary = loadLibrary;
      if (google) Object.defineProperty(window, 'google', google);
      else Reflect.deleteProperty(window, 'google');
    }
  });

  it('passes the a11y audit', async () => {
    await expect(element).shadowDom.to.be.accessible();
  });
});
