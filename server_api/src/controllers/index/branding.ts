interface Branding {
  manifest: string;
  title: string;
  description: string;
}
const sites: Record<string, Branding> = {
  "betrireykjavik.is": {
    manifest: "manifest_br",
    title: "Betri Reykjavík",
    description:
      "Betri Reykjavík er samráðsverkefni Reykjavíkurborgar, Íbúa ses og Reykvíkinga.",
  },
  "betraisland.is": {
    manifest: "manifest_bi",
    title: "Betra Ísland",
    description: "Betra Ísland er samráðsvefur fyrir alla Íslendinga",
  },
  "yrpri.org": {
    manifest: "manifest_yp",
    title: "Your Priorities",
    description: "Citizen participation application",
  },
  "engagebritain.org": {
    manifest: "manifest_eb",
    title: "Engage Britain",
    description:
      "Engage Britain is a fully independent charity that brings people together to tackle our country’s biggest challenges.",
  },
  "mycitychallenge.org": {
    manifest: "manifest_my_city_challenge",
    title: "My City Challenge",
    description: "My City Challenge",
  },
  "tarsalgo.net": {
    manifest: "manifest_tarsalgo",
    title: "társalgó",
    description: "tarsalgo.net",
  },
  "openmontana.org": {
    manifest: "manifest_open_montana",
    title: "Open Montana",
    description:
      "For transparent, participatory, and collaborative governance.",
  },
  "parliament.scot": {
    manifest: "manifest_parlscott",
    title: "Engage - Scottish Parliament",
    description: "Engage with the Scottish Parliament",
  },
  "junges.wien": {
    manifest: "manifest_junges_wien",
    title: "Junges Wien",
    description:
      "Die Junges Wien - Plattform dient der Stadt Wien zur Ideen-Einreichung und zur Projektabstimmung für die erste partizipative Wiener Kinder- und Jugendmillion. #jungeswien",
  },
  "smarter.nj.gov": {
    manifest: "manifest_smarternj",
    title: "SmarterNJ",
    description:
      "SmarterNJ is an open government initiative that uses new and innovative technology to meaningfully engage New Jerseyans. Your participation in SmarterNJ will allow us to create policies, programs and services that are more effective, more efficient, and more impactful for all New Jerseyans.",
  },
  "puttingcommunitiesfirst.org.uk": {
    manifest: "manifest_community_fund",
    title: "The National Lottery Community Fund",
    description:
      "Now is the time for a conversation about how The National Lottery Community Fund can best support UK communities to prosper and thrive.",
  },
};
sites["ypus.org"] = sites["yrpri.org"];
export function brandingFor(hostname: string): Branding {
  const host = Object.keys(sites).find((host) => hostname.includes(host));
  return host
    ? sites[host]
    : {
        manifest: process.env.YP_INDEX_MANIFEST_PATH || "manifest_yp",
        title: process.env.YP_INDEX_APP_NAME || "Your Priorities",
        description:
          process.env.YP_INDEX_DESCRIPTION ||
          "Citizen participation application",
      };
}
