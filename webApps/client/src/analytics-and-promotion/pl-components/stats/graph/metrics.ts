import numberFormatter, { durationFormatter } from "../../util/number-formatter.js";

export const METRIC_MAPPING: Record<string, string> = {
  'Unique visitors (last 30 min)': 'visitors',
  'Pageviews (last 30 min)': 'pageviews',
  'Unique visitors': 'visitors',
  'Visit duration': 'visit_duration',
  'Total pageviews': 'pageviews',
  'Bounce rate': 'bounce_rate',
  'Unique conversions': 'conversions',
};

export const METRIC_LABELS: Record<string, string> = {
  visitors: 'Visitors',
  pageviews: 'Pageviews',
  bounce_rate: 'Bounce Rate',
  visit_duration: 'Visit Duration',
  conversions: 'Converted Visitors',
};

export const METRIC_FORMATTER: Record<string, (value: number) => string | number> = {
  visitors: numberFormatter,
  pageviews: numberFormatter,
  bounce_rate: (number: number) => `${number}%`,
  visit_duration: durationFormatter,
  conversions: numberFormatter,
};
