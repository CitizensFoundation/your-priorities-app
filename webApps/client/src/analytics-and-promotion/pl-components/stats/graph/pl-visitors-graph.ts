import { LitElement, css, html, nothing } from 'lit';
import { property, customElement } from 'lit/decorators.js';

import { METRIC_MAPPING } from "./metrics.js";
import * as api from '../../api.js';
import * as storage from '../../util/storage.js';
import './pl-top-stats.js';
import './pl-line-graph.js';
import { PlausibleBaseElementWithState } from '../../pl-base-element-with-state';

@customElement('pl-visitors-graph')
export class PlausibleVisitorsGraph extends PlausibleBaseElementWithState {
  @property({ type: Object })
  history!: any;

  @property({ type: String })
  metric!: string;

  @property({ type: Object })
  topStatData: PlausibleTopStatsData | undefined | null;

  @property({ type: Object })
  graphData: any;

  // The current-visitors API does not support filtering by custom properties
  // this is a workaround
  @property({ type: Boolean })
  useTopStatsForCurrentVisitors = false;

  constructor() {
    super();
  }

  static override get styles() {
    return [...super.styles];
  }

  override connectedCallback(): void {
    super.connectedCallback();

    this.metric = storage.getItem(`metric__${this.site.domain}`) || 'visitors';

    this.timer?.onTick(this.fetchGraphData, this.connectionSignal);
    this.timer?.onTick(this.fetchTopStatData, this.connectionSignal);
  }

  override updated(changedProperties: Map<string | number | symbol, unknown>): void {
    super.updated(changedProperties);

    if (changedProperties.get('query')) {
      this.fetchGraphData();
      this.fetchTopStatData();
      //TODO: move this logic out of the updated call
      const savedMetric = storage.getItem(`metric__${this.site.domain}`);
      const topStatLabels =
        this.topStatData &&
        this.topStatData.top_stats
          .map(({ name }) => METRIC_MAPPING[name])
          .filter(name => name);
      const prevTopStatLabels =
        changedProperties.get('topStatData') &&
        (changedProperties.get('topStatData') as PlausibleTopStatsData).top_stats
          .map(({ name }) => METRIC_MAPPING[name])
          .filter(name => name);
      if (topStatLabels && `${topStatLabels}` !== `${prevTopStatLabels}`) {
        if (!topStatLabels.includes(savedMetric!) && savedMetric !== '') {
          if (this.query!.filters!.goal && this.metric !== 'conversions') {
            this.metric = 'conversions';
          } else {
            this.metric = topStatLabels[0];
          }
        } else {
          this.metric = savedMetric!;
        }
      }
    } else if (changedProperties.get('metric')) {
      this.fetchGraphData();
    }
  }

  override firstUpdated() {
    this.fetchGraphData();
    this.fetchTopStatData();

  }

  updateMetric = (newMetric: string) => {
    if (newMetric === this.metric) {
      storage.setItem(`metric__${this.site.domain}`, '');
      //this.metric = '';
      //this.graphData = undefined;
    } else {
      storage.setItem(`metric__${this.site.domain}`, newMetric);
      this.metric = newMetric;
    }
  };

  fetchGraphData = () => {
    if (this.metric) {
      api
        .get(
          this.proxyUrl,
          `/api/stats/${encodeURIComponent(this.site!.domain!)}/main-graph`,
          this.query,
          { metric: this.metric || 'none' }
        )
        .then(res => {
          this.graphData = res;
        });
    }
  };

  fetchTopStatData = () => {
    api
      .get(
        this.proxyUrl,
        `/api/stats/${encodeURIComponent(this.site!.domain!)}/top-stats`,
        this.query
      )
      .then(res => {
        if (
          this.useTopStatsForCurrentVisitors &&
          this.query.period == 'realtime'
        ) {
          res.top_stats[0] = {
            name: res.top_stats[0].name,
            value: res.top_stats[1].value,
          };
        }
        this.topStatData = res;
      });
  };

  renderInner() {
    const theme =
      document.querySelector('html')!.classList.contains('dark') || false;

    return html`
      <pl-line-graph
        .graphData="${this.graphData}"
        .topStatData=${this.topStatData ?? undefined}
        .site="${this.site}"
        .query="${this.query}"
        .darkTheme="${theme}"
        .metric="${this.metric!}"
        .updateMetric="${this.updateMetric}"
      ></pl-line-graph>
    `;
  }

  override render() {
    return html`
    <div class="graph-inner">
      <div
        class="${
          this.topStatData && !this.graphData
            ? 'pt-52 sm:pt-56 md:pt-60'
            : this.metric
            ? 'pt-32 sm:pt-36 md:pt-48'
            : 'pt-16 sm:pt-14 md:pt-18 lg:pt-5'
        } mx-auto ${this.topStatData ? '' : 'loading'}"
      >
        <div></div>
      </div>
    </div>
  ${this.topStatData ? this.renderInner() : nothing}

`;
  }
}

// Preserve the existing SDK exports.
export { METRIC_MAPPING, METRIC_FORMATTER, METRIC_LABELS } from "./metrics.js";
