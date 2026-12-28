import { html, css, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import "@material/web/button/outlined-button.js";
import "@material/web/button/text-button.js";
import "@material/web/textfield/outlined-text-field.js";
import "lit-google-map";
import { YpBaseElement } from "../common/yp-base-element.js";

type Place = {
  formatted_address?: string;
  geometry?: { location: { lat(): number; lng(): number } };
};
type PlacesService = new (node: HTMLElement) => {
  findPlaceFromQuery(request: { query: string; fields: string[] },
    receive: (places: Place[] | null, status: string) => void): void;
};

@customElement("yp-post-location")
export class YpPostLocation extends YpBaseElement {
  @property({ attribute: false }) group?: YpGroupData;
  @property({ attribute: false }) post?: YpPostData;
  @property({ attribute: false }) location?: YpLocationData;
  @state() private busy = false;
  @state() private message = "";
  private request = 0;
  private searchTimer?: number;

  static override get styles() {
    return [super.styles, css`
      :host { display: block; width: 100%; min-width: 0; }
      #map { width: 100%; height: clamp(11rem, 36vw, 16rem); }
      .tools { display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; margin-block: 0.75rem; }
      md-outlined-text-field { flex: 1 1 10rem; min-width: 0; }
      [role="status"] { overflow-wrap: anywhere; }
    `];
  }

  override disconnectedCallback() {
    ++this.request;
    clearTimeout(this.searchTimer);
    this.busy = false;
    super.disconnectedCallback();
  }

  override willUpdate(changes: Map<PropertyKey, unknown>) {
    // Removing the slotted element alone leaves its native pin and listeners on the map.
    if (!this.location || !this.group || !window.appGlobals.googleMapsApiKey) {
      this.shadowRoot?.querySelector<HTMLElement & { changeMap(map: null): void }>(
        "lit-google-map-marker"
      )?.changeMap(null);
    }
    if (changes.has("post") || changes.has("group")) {
      ++this.request;
      clearTimeout(this.searchTimer);
      this.busy = false;
      this.message = "";
    }
  }

  override render() {
    if (!this.group || !window.appGlobals.googleMapsApiKey) return nothing;
    const setting = this.group.configuration.defaultLocationLongLat ||
      this.group.Community?.configuration?.defaultLocationLongLat;
    const [longitude, latitude] = setting?.split(",").map(Number) ?? [];
    const lat = this.location?.latitude ?? (Number.isFinite(latitude) ? latitude : 64.13897);
    const lng = this.location?.longitude ?? (Number.isFinite(longitude) ? longitude : -21.87691);
    return html`
      <div class="tools">
        <md-outlined-text-field id="mapSearchInput" .label=${this.t("maps.searchInput")}
          .maxLength=${100} @keydown=${this.submitOnEnter}></md-outlined-text-field>
        <md-text-button type="button" ?disabled=${this.busy}
          @click=${this.search}>${this.t("maps.search")}</md-text-button>
      </div>
      <lit-google-map id="map" api-key=${window.appGlobals.googleMapsApiKey}
        version="weekly" .zoom=${this.location?.map_zoom ?? 13}
        .centerLatitude=${lat} .centerLongitude=${lng} .styles=${[]} fit-to-markers>
        ${this.location ? html`<lit-google-map-marker
          slot="markers" .latitude=${lat} .longitude=${lng}></lit-google-map-marker>` : nothing}
      </lit-google-map>
      <div id="attribution"></div>
      <div role="status">${this.busy ? this.t("Loading") : this.message}</div>
      <div class="tools">
        ${navigator.geolocation ? html`<md-outlined-button id="usePosition" type="button"
          ?disabled=${this.busy} @click=${this.usePosition}>${this.t("useMyPosition")}</md-outlined-button>` : nothing}
        ${this.location ? html`<md-text-button type="button" id="removePosition"
          @click=${() => this.select(undefined)}>${this.t("removePosition")}</md-text-button>` : nothing}
      </div>
    `;
  }

  private submitOnEnter(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    this.search();
  }

  private select(location?: YpLocationData, address = "") {
    this.request++;
    clearTimeout(this.searchTimer);
    this.busy = false;
    this.message = address;
    this.location = location;
    this.fire("yp-location-changed", location ?? null);
    if (location) {
      const map = this.$$("#map") as YpLitGoogleMapElement & {
        map?: { setCenter(point: {lat: number; lng: number}): void; setZoom(zoom: number): void };
      };
      map.map?.setCenter({ lat: location.latitude, lng: location.longitude });
      map.map?.setZoom(location.map_zoom ?? 15);
    }
  }

  private failed(id: number) {
    if (id !== this.request) return;
    clearTimeout(this.searchTimer);
    this.busy = false;
    this.message = this.t("positionFailed");
  }

  private usePosition() {
    if (this.busy) return;
    this.busy = true;
    const id = ++this.request;
    navigator.geolocation.getCurrentPosition(position => {
      if (this.request === id) this.select({
        latitude: position.coords.latitude, longitude: position.coords.longitude, map_zoom: 15,
      });
    }, () => this.failed(id), { timeout: 10000 });
  }

  private search() {
    const query = (this.$$("#mapSearchInput") as HTMLInputElement).value.trim();
    if (this.busy || !query) return;
    const id = ++this.request;
    this.busy = true;
    try {
      const Service = (window as Window & {
        google?: { maps?: { places?: { PlacesService?: PlacesService } } };
      }).google?.maps?.places?.PlacesService;
      if (!Service) return this.failed(id);
      const service = new Service(this.$$("#attribution") as HTMLElement);
      this.searchTimer = window.setTimeout(() => this.failed(id), 15000);
      service.findPlaceFromQuery({ query, fields: ["geometry", "formatted_address"] }, (results, status) => {
        if (this.request !== id || !this.busy) return;
        const result = results?.[0];
        const point = result?.geometry?.location;
        if (status !== "OK" || !point) return this.failed(id);
        this.select({ latitude: point.lat(), longitude: point.lng(), map_zoom: 15 }, result?.formatted_address);
      });
    } catch {
      this.failed(id);
    }
  }
}
