import axios, { type AxiosRequestConfig, type AxiosResponse } from "axios";
import FormData from "form-data";
import { PassThrough, type Readable } from "node:stream";

export interface RequestOptions {
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  qs?: object;
  json?: unknown;
  formData?: Record<string, unknown>;
  encoding?: BufferEncoding | null;
  timeout?: number;
  followRedirect?: boolean;
  body?: unknown;
}

type Input = string | RequestOptions;
type Transport = typeof axios;
export interface RequestResponse<T> {
  statusCode: number;
  statusMessage: string;
  headers: AxiosResponse["headers"];
  body: T;
}

type Callback<T> = (
  err: NodeJS.ErrnoException | null,
  response: RequestResponse<T> | null,
  body?: T,
) => void;

export interface RequestMethod<Body> {
  (input: Input): PassThrough;
  <T = Body>(input: Input, callback: Callback<T>): null;
}

interface RequestClient<Body> extends RequestMethod<Body> {
  defaults(
    overrides: RequestOptions & { encoding: null },
  ): RequestClient<Buffer>;
  defaults(overrides?: RequestOptions): RequestClient<Body>;
  get: RequestMethod<Body>;
  post: RequestMethod<Body>;
  put: RequestMethod<Body>;
  head: RequestMethod<Body>;
  delete: RequestMethod<Body>;
}

const mergeOptions = (defaults: RequestOptions, overrides: RequestOptions) => {
  return {
    ...defaults,
    ...overrides,
    headers: {
      ...(defaults.headers || {}),
      ...(overrides.headers || {}),
    },
  };
};

const normalizeInput = (input: Input, methodOverride?: string) => {
  const options: RequestOptions =
    typeof input === "string"
      ? { url: input }
      : input && typeof input === "object"
        ? { ...input }
        : {};

  options.method = (methodOverride || options.method || "GET").toUpperCase();
  return options;
};

const appendFormValue = (form: FormData, key: string, value: unknown) => {
  if (Array.isArray(value)) {
    value.forEach((entry) => appendFormValue(form, key, entry));
    return;
  }

  if (
    value &&
    typeof value === "object" &&
    Object.prototype.hasOwnProperty.call(value, "value")
  ) {
    const part = value as { value: unknown; options?: FormData.AppendOptions };
    form.append(key, part.value, part.options || undefined);
  } else {
    form.append(key, value == null ? "" : value);
  }
};

const buildFormData = (formDataInput: Record<string, unknown>) => {
  const form = new FormData();

  Object.entries(formDataInput || {}).forEach(([key, value]) => {
    appendFormValue(form, key, value);
  });

  return form;
};

const shouldUseJson = (options: RequestOptions) => {
  return options.json !== undefined && options.json !== false;
};

const buildAxiosConfig = (options: RequestOptions, streamResponse = false) => {
  const headers = { ...(options.headers || {}) };
  const config: AxiosRequestConfig = {
    url: options.url,
    method: (options.method || "GET").toLowerCase(),
    headers,
    params: options.qs,
    responseType: streamResponse
      ? "stream"
      : options.encoding === null
        ? "arraybuffer"
        : "text",
    responseEncoding:
      !streamResponse && options.encoding !== null
        ? options.encoding || "utf8"
        : undefined,
    timeout: options.timeout,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    validateStatus: () => true,
  };

  if (options.followRedirect === false) {
    config.maxRedirects = 0;
  }

  if (options.formData) {
    const form = buildFormData(options.formData);
    config.data = form;
    Object.assign(headers, form.getHeaders());
  } else if (shouldUseJson(options)) {
    if (options.json !== true) {
      config.data = options.json;
    } else if (options.body !== undefined) {
      config.data = options.body;
    }

    if (!headers["Content-Type"] && !headers["content-type"]) {
      headers["Content-Type"] = "application/json";
    }
  } else if (options.body !== undefined) {
    config.data = options.body;
  }

  return config;
};

const normalizeBody = (
  response: AxiosResponse<string | Buffer>,
  options: RequestOptions,
): unknown => {
  let body = response.data;

  if (options.encoding === null) {
    return Buffer.isBuffer(body) ? body : Buffer.from(body);
  }

  if (Buffer.isBuffer(body)) {
    body = body.toString(options.encoding || "utf8");
  } else if (body == null) {
    body = "";
  } else if (typeof body !== "string") {
    if (shouldUseJson(options)) {
      return body;
    }

    body = String(body);
  }

  if (shouldUseJson(options) && body !== "") {
    try {
      return JSON.parse(body);
    } catch (error) {
      return body;
    }
  }

  return body;
};

const buildResponse = <T>(
  response: AxiosResponse,
  body: T,
): RequestResponse<T> => {
  return {
    statusCode: response.status,
    statusMessage: response.statusText,
    headers: response.headers,
    body,
  };
};

const normalizeTransportError = (cause: unknown): NodeJS.ErrnoException => {
  const error = cause as NodeJS.ErrnoException & {
    cause?: NodeJS.ErrnoException;
  };
  if (!error || typeof error !== "object") {
    return error;
  }

  if (!error.errno) {
    Object.assign(error, { errno: error.code || error.cause?.code });
  }

  return error;
};

const createRequestStream = async (
  transport: Transport,
  options: RequestOptions,
  output: PassThrough,
) => {
  try {
    const response = await transport<Readable>(buildAxiosConfig(options, true));
    const responseMeta = buildResponse(response, response.data);

    output.emit("response", responseMeta);
    response.data.on("error", (error) =>
      output.emit("error", normalizeTransportError(error)),
    );
    response.data.pipe(output);
  } catch (error) {
    output.emit("error", normalizeTransportError(error));
  }
};

const executeRequest = async <T>(
  transport: Transport,
  options: RequestOptions,
  callback: Callback<T>,
) => {
  try {
    const response = await transport<string | Buffer>(
      buildAxiosConfig(options),
    );
    const body = normalizeBody(response, options) as T;
    const requestResponse = buildResponse(response, body);

    callback(null, requestResponse, body);
  } catch (error) {
    callback(normalizeTransportError(error), null, undefined);
  }
};

export function createRequestClient<Body = string>(
  defaultOptions: RequestOptions = {},
  transport: Transport = axios,
): RequestClient<Body> {
  const method = (override?: string): RequestMethod<Body> => {
    function request(input: Input): PassThrough;
    function request<T>(input: Input, callback: Callback<T>): null;
    function request<T>(input: Input, callback?: Callback<T>) {
      const options = mergeOptions(
        defaultOptions,
        normalizeInput(input, override),
      );
      if (typeof callback === "function") {
        void executeRequest(transport, options, callback);
        return null;
      }

      const output = new PassThrough();
      void createRequestStream(transport, options, output);
      return output;
    }
    return request;
  };

  function defaults(
    overrides: RequestOptions & { encoding: null },
  ): RequestClient<Buffer>;
  function defaults(overrides?: RequestOptions): RequestClient<Body>;
  function defaults(overrides: RequestOptions = {}) {
    return createRequestClient<Body | Buffer>(
      mergeOptions(defaultOptions, overrides),
      transport,
    );
  }

  return Object.assign(method(), {
    defaults,
    get: method("GET"),
    post: method("POST"),
    put: method("PUT"),
    head: method("HEAD"),
    delete: method("DELETE"),
  });
}

export default createRequestClient();
