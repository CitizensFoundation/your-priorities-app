import _ from "lodash";
import type { DomainConfiguration } from "../../models/documents.js";
const scriptValue = (value: string) =>
  JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
const plausibleCode = `
  <script defer data-domain="DATADOMAIN" src="https://plausible.io/js/plausible.js"></script>
  <script>window.plausible = window.plausible || function() { (window.plausible.q = window.plausible.q || []).push(arguments) }</script>
`;
const getGA4Code = (tag: string) => {
  return `
    <script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tag)}"></script>
    <script>
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      gtag('js', new Date());
      gtag('config', ${scriptValue(tag)},  { 'anonymize_ip': true });
    </script>
  `;
};
const getPlausibleCode = (dataDomain: string) => {
  return plausibleCode.replace("DATADOMAIN", () => _.escape(dataDomain));
};
const ziggeoHeaders = (ziggeoApplicationToken: string) => {
  return `
  <link rel="stylesheet" href="https://assets.ziggeo.com/v2-stable/ziggeo.css" />
  <script src="https://assets.ziggeo.com/v2-stable/ziggeo.js"></script>
  <script>
    var ziggeoApp = new ZiggeoApi.V2.Application({
      token:${scriptValue(ziggeoApplicationToken)},
      webrtc_streaming_if_necessary: true,
      "video_profile": "r10c5c4a98bf3c636af176586ca911a0",
      recordingwidth: "1280",
      recordingheight: "720",
      webrtc_on_mobile: true,
      debug: true
    });
  </script>
`;
};

export function insertHeaders(
  template: string,
  config: DomainConfiguration | null | undefined,
  modern: boolean,
) {
  const {
    ziggeoApplicationToken,
    preloadCssUrl,
    plausibleDataDomains,
    ga4Tag,
  } = config ?? {};
  const head = '<html lang="en">';
  if (process.env.ZIGGEO_ENABLED && ziggeoApplicationToken)
    template = template.replace(
      head,
      () => head + ziggeoHeaders(ziggeoApplicationToken),
    );
  if (preloadCssUrl)
    template = template.replace(
      head,
      () =>
        head + '<link rel="stylesheet" href="' + _.escape(preloadCssUrl) + '">',
    );

  const plausible = modern
    ? /<meta name="XplcX" content="XplcX"\s*\/?>/
    : /XplcX/;
  const ga4 = modern ? /<meta name="Xga4X" content="Xga4X"\s*\/?>/ : /Xga4X/;
  return template
    .replace(plausible, () =>
      plausibleDataDomains && plausibleDataDomains.length > 5
        ? getPlausibleCode(plausibleDataDomains)
        : "",
    )
    .replace(ga4, () =>
      ga4Tag && ga4Tag.length > 4 ? getGA4Code(ga4Tag) : "",
    );
}
