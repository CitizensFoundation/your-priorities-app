import type { YpRequest } from "../../../httpTypes.js";
import { send, type AnalyticsResponse } from "./request.js";
import type { CollectionScope } from "./statsCalc.js";

function options(path: string) {
  const base = process.env.AC_ANALYTICS_BASE_URL;
  if (!base) throw new Error("Analytics is not configured");
  return {
    url: base + path,
    headers: { "X-API-KEY": process.env.AC_ANALYTICS_KEY || "" },
  };
}

export async function getFromAnalyticsApi(
  req: YpRequest,
  feature: "wordclouds" | "similarities_weights",
  scope: CollectionScope,
) {
  const id = req.params.id;
  const key = `cachev5:getAnalytics:${feature}:${scope}:${id}`;
  const cached = await req.redisClient.get(key);
  if (cached) return JSON.parse(cached) as AnalyticsResponse;
  const response = await send(
    options(`${feature}/${scope}/${process.env.AC_ANALYTICS_CLUSTER_ID}/${id}`),
  );
  const ttl = parseInt(process.env.SIMILARITIES_CACHE_TTL ?? "900");
  await req.redisClient.setEx(
    key,
    ttl > 0 ? ttl : 900,
    JSON.stringify(response),
  );
  return response;
}

export async function triggerSimilaritiesTraining(
  scope: CollectionScope,
  id: string | number,
) {
  return send({
    ...options(
      `trigger_similarities_training/${scope}/${process.env.AC_ANALYTICS_CLUSTER_ID}/${id}`,
    ),
    method: "PUT",
    json: {},
  });
}

export async function convertDocxSurveyToJson(
  formData: Record<string, unknown>,
) {
  const result = await send({
    ...options("convert_doc_x_survey_to_json"),
    method: "PUT",
    formData,
  });
  return JSON.parse(result.body) as unknown;
}
