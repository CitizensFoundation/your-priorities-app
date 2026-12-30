import request, { type RequestOptions } from "../../../utils/requestCompat.js";

export interface AnalyticsResponse<T = string> {
  statusCode: number;
  statusMessage: string;
  headers: object;
  body: T;
}

export function send<T = string>(options: RequestOptions, accepted = [200]) {
  return new Promise<AnalyticsResponse<T>>((resolve, reject) => {
    request<T>(options, (error, response) => {
      if (error) return reject(error);
      if (!response) return reject(new Error("Empty analytics response"));
      if (!accepted.includes(response.statusCode))
        return reject(response.statusCode);
      resolve(response);
    });
  });
}
