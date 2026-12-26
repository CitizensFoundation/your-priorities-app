import { YpServerApi } from '../YpServerApi.js';
import { YpAppGlobals } from '../../yp-app/YpAppGlobals.js';
import { YpAppUser } from '../../yp-app/YpAppUser.js';
import i18next from 'i18next';
import HttpApi from 'i18next-http-backend';
import { nothing } from 'lit';
// These component fixtures use exact local paths. Never proxy unmatched
// API calls to a developer's configured backend.
class ClientTestApi {
  private responses = new Map<string, unknown>();
  private original = window.fetch;

  constructor() {
    window.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (!url.pathname.startsWith("/api/")) return this.original.call(window, input, init);
      request.signal.throwIfAborted();
      const key = request.method + " " + url.pathname + url.search;
      if (!this.responses.has(key)) {
        return Response.json({ error: "No fixture for " + key }, { status: 404 });
      }
      return Response.json(this.responses.get(key));
    };
  }

  get(path: string, data: unknown, _options?: unknown) {
    this.responses.set("GET " + path, data);
    return this;
  }

  post(path: string, data: unknown, _options?: unknown) {
    this.responses.set("POST " + path, data);
    return this;
  }

  delete(path: string, data: unknown, _options?: unknown) {
    this.responses.set("DELETE " + path, data);
    return this;
  }

  reset() {
    window.fetch = this.original;
  }
}

declare let __LOCALES_DIR__: string;

export class YpTestHelpers {
  static async setupApp() {
    // Let icon ligatures render before auditing visible labels.
    await document.fonts.load('24px "Material Symbols Outlined"');
    window.serverApi = new YpServerApi();
    window.appGlobals = new YpAppGlobals(window.serverApi);
    window.appUser = new YpAppUser(window.serverApi);
    const localesFolder = typeof __LOCALES_DIR__ !== 'undefined' ? __LOCALES_DIR__ : 'locales';
    await i18next.use(HttpApi).init({
      lng: 'en',
      fallbackLng: 'en',
      backend: { loadPath: `/${localesFolder}/{{lng}}/{{ns}}.json` },
    });

    window.appGlobals.locale = 'en';
    window.appGlobals.i18nTranslation = i18next;
    window.appGlobals.haveLoadedLanguages = true;
  }

  static get fetchMockConfig() {
    return { headers: {
      'Content-Type': 'application/json',
  }};
  }

  static getDomain() {
    return {
      id: 1,
      name: 'Betri Reykjavik Test',
      description: '',
      counter_posts: 10,
      counter_points: 11,
      counter_users: 12,
      configuration: {},
      Communities: [
        {
          id: 1,
          name: 'BEE',
          description: '',
          counter_posts: 10,
          counter_points: 11,
          counter_users: 12,
          configuration: {

          }
        } as YpCommunityData
      ]
    } as YpDomainData
  }

  static getCommunity() {
    return {
     id: 1,
      name: 'Betri Reykjavik Test',
      description: '',
      counter_posts: 10,
      counter_points: 11,
      counter_users: 12,
      configuration: {

      },
      domain_id: 1,
      Domain: YpTestHelpers.getDomain(),
      Groups: [
        {
          id: 1,
          name: 'Betri Reykjavik Test',
          objectives: '',
          counter_posts: 10,
          counter_points: 11,
          counter_users: 12,
          configuration: {
          }
        } as YpGroupData
      ]
    } as YpCommunityData;
  }

  static getPost() {
    return {
      id: 1,
      language: 'en',
      location:{
        latitude: 2,
        longitude: 3,
      },
      name: 'Robert',
      group_id: 1,
      description: 'Post-Test',
      counter_endorsements_up: 2,
      counter_endorsements_down: 4,
      counter_points: 5,
      Group: {
        id: 1,
        name: 'Alexi',
        community_id: 1,
        counter_points: 1,
        counter_users: 2,
        counter_posts: 1,
        configuration: {
          makeMapViewDefault: false
        }
      }
    } as YpPostData;
  }

  static getPoint() {
    return {
      id: 1,
      public_data: {},
      created_at: new Date(),
      counter_quality_up: 3,
      counter_quality_down: 2,
      content: 'Betri-Alexander',
      value: 1,
      PointRevisions: [
        {
          id: 1,
          content: "Blah",
          User: {
            id: 1,
            email: "blah@blah.is",
            name: "bluh"
          }
        }
      ],
    } as YpPointData;
  }


  static getUser() {
    return {
      id: 1,
      name: 'YURR'
    } as YpUserData
  }

  static getGroup() {
    return {
      id: 1,
      name: 'Betri Reykjavik Test',
      objectives: '',
      community_id: 1,
      Community: YpTestHelpers.getCommunity(),
      counter_posts: 10,
      counter_points: 11,
      counter_users: 12,
      configuration: {
        makeMapViewDefault: false
      }
    } as YpGroupData
  }

  static getGroupResults() {
    return {
      group: YpTestHelpers.getGroup(),
      hasNonOpenPosts: true
    }
  }

  static getImages() {
    return [{
      description: 'Tekinn af ',
      photographer_name: 'Alexander',
      id: 2,
      formats: JSON.stringify(Array(4).fill("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'/%3E")),
      user_id: 2,
    }] as Array<YpImageData>
  }

  static getFetchMock() {
    const fetchMock = new ClientTestApi();
    return fetchMock.get('/api/domains', { domain: YpTestHelpers.getDomain() }, YpTestHelpers.fetchMockConfig).
      get('/api/videos/hasVideoUploadSupport', { hasTranscriptSupport: true, hasVideoUploadSupport: true }, YpTestHelpers.fetchMockConfig).
      get('/api/audios/hasAudioUploadSupport', { hasAudioUploadSupport: true }, YpTestHelpers.fetchMockConfig).
      get('/api/users/loggedInUser/isloggedin', { notLoggedIn: true }, YpTestHelpers.fetchMockConfig).
      get('/api/users/loggedInUser/memberships', { GroupUsers: [], CommunityUsers: [], DomainUsers: []}, YpTestHelpers.fetchMockConfig).
      get('/api/users/has/AutoTranslation', { hasAutoTranslation: true }, YpTestHelpers.fetchMockConfig).
      get('/api/users/loggedInUser/promoterRights', {}, YpTestHelpers.fetchMockConfig).
      get('/api/users/loggedInUser/adminRights', { GroupAdmins: [], CommunityAdmins: [], DomainAdmins: [] }).
      get('/api/images/2/commentsCount', { count: 0 }).
      get('/api/images/2/comments', []).
      get('/api/points/1/commentsCount', { count: 0 }).
      get('/api/points/1/comments', []).
      post('/api/users/createActivityFromApp', {})
  }

  static renderCommonHeader() {
    // The first root node is the element that open-wc returns for inspection.
    // Keep shared test styles out of the fixture so it actually tests the element.
    if (!document.querySelector("link[data-client-fonts]")) {
      const fonts = document.createElement("link");
      fonts.rel = "stylesheet";
      fonts.href = "/client-fonts.css";
      fonts.dataset.clientFonts = "";
      document.head.append(fonts);
    }
    return nothing;
  }
}
