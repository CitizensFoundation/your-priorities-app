import type { getUrlPreview } from "../../services/urlPreviewService.js";
export const translateToObsFormat = (
  json: Awaited<ReturnType<typeof getUrlPreview>>["result"],
) => {
  return [
    {
      url: json.ogUrl,
      type: json.ogType,
      title: json.ogTitle,
      version: "1.0",
      description: json.ogDescription,
      provider_url: json.ogUrl,
      request_url: json.requestUrl,
      provider_name: json.ogSiteName,
      thumbnail_url: json.ogImage?.[0]?.url ?? "",
      thumbnail_width: json.ogImage?.[0]?.width ?? "",
      thumbnail_height: json.ogImage?.[0]?.height ?? "",
    },
  ];
};
