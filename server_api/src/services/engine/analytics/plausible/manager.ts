import moment from "moment";
import { setTimeout as delay } from "node:timers/promises";
import { send } from "../request.js";
import { allGoals } from "./goals.js";
export { addPlausibleEvent } from "./events.js";

function configuration() {
  const base = process.env.PLAUSIBLE_BASE_URL;
  const token = process.env.PLAUSIBLE_API_KEY;
  if (!base || !token) return;
  const api = new URL(base);
  // Keep bearer authentication out of the URL and logs.
  api.username = "";
  api.password = "";
  if (!api.pathname.endsWith("/")) api.pathname += "/";
  return {
    api,
    headers: {
      Authorization: "Bearer " + token,
      "X-Forwarded-For": "127.0.0.1",
      "Content-Type": "application/json",
    },
  };
}

export function proxyUrl(
  api: URL,
  relative: string,
  props: Record<string, string>,
) {
  const url = new URL(relative, api);
  if (
    url.origin !== api.origin ||
    !/^\/api\/(?:v1\/)?stats\//.test(url.pathname)
  )
    throw new Error("Invalid statistics path");
  const query = url.searchParams;
  if (/timeseries|aggregate/.test(url.pathname)) {
    const [key, value] = Object.entries(props)[0];
    query.set(
      "filters",
      [query.get("filters"), `event:props:${key}==${value}`]
        .filter(Boolean)
        .join(";"),
    );
    query.delete("with_imported");
    if (query.get("period") === "all") {
      const earliest = moment("2022-08-13");
      const requested = moment(query.get("statsBegin"), "YYYY-MM-DD");
      const start =
        requested.isValid() && requested.isAfter(earliest)
          ? requested
          : earliest;
      query.set("period", "custom");
      query.set(
        "date",
        start.format("YYYY-MM-DD") + "," + moment().format("YYYY-MM-DD"),
      );
    }
    query.delete("statsBegin");
  } else {
    const filters = JSON.parse(query.get("filters") || "{}");
    query.set(
      "filters",
      JSON.stringify({
        ...filters,
        props: url.pathname.includes("/property/") ? {} : props,
      }),
    );
  }
  return url.href;
}

export async function plausibleStatsProxy(
  relative: string,
  props: Record<string, string>,
) {
  const config = configuration();
  if (!config) return;
  const { api, headers } = config;
  const response = await send({
    url: proxyUrl(api, relative, props),
    headers: {
      ...headers,
      Accept: "application/json",
      "User-Agent": "your priorities",
    },
    followRedirect: false,
  });
  return response.body;
}

export async function getPlausibleStats(params: string) {
  const config = configuration();
  if (!config) return;
  return (
    await send({
      url: config.api.href + "stats/" + params,
      headers: config.headers,
    })
  ).body;
}

export async function addAllPlausibleGoals() {
  const config = configuration();
  if (!config) return;
  for (const event_name of allGoals) {
    await send({
      method: "PUT",
      url: config.api.href + "sites/goals",
      formData: {
        site_id: process.env.PLAUSIBLE_SITE_NAME,
        goal_type: "event",
        event_name,
      },
      headers: {
        Authorization: config.headers.Authorization,
        "User-Agent": "your priorities",
      },
    });
    await delay(1);
  }
}

export async function sendPlausibleFavicon(sourceName: string) {
  const config = configuration();
  if (!config) return;
  const { api, headers } = config;
  const url = new URL(
    "/favicon/sources/" + encodeURIComponent(sourceName),
    api,
  );
  const response = await send<Buffer>({
    url: url.href,
    encoding: null,
    headers: { ...headers, "Content-Type": "image/x-icon" },
  });
  return response.body;
}
