type Transport = (
  url: string,
  init: RequestInit,
) => Promise<Pick<Response, "status" | "ok" | "statusText" | "json">>;
export type RemoteChoice = Omit<AoiChoiceData, "data"> & {
  data: string | AoiAnswerToVoteOnData;
};

export function decodeChoice(row: RemoteChoice): AoiChoiceData {
  const raw = row.data;
  if (typeof raw !== "string") return { ...row, data: raw };
  try {
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === "object" &&
      "content" in value &&
      typeof value.content === "string"
    ) {
      const choiceId =
        "choiceId" in value && typeof value.choiceId === "number"
          ? value.choiceId
          : row.id;
      return { ...row, data: { ...value, content: value.content, choiceId } };
    }
  } catch {
    // Old surveys stored answers as plain text.
  }
  return { ...row, data: { content: raw, choiceId: row.id } };
}

export class Pairwise {
  constructor(
    private readonly transport: Transport = fetch,
    private readonly host = process.env.PAIRWISE_API_HOST,
  ) {}
  async request(
    path: string,
    method: "GET" | "PUT" | "POST" = "GET",
    body?: object,
    description = "Pairwise request",
  ) {
    const credentials =
      process.env.PAIRWISE_USERNAME + ":" + process.env.PAIRWISE_PASSWORD;
    const response = await this.transport(this.host + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Basic " + Buffer.from(credentials).toString("base64"),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok)
      throw new Error(
        `${description} failed: HTTP ${response.status} ${response.statusText}`,
      );
    return response;
  }

  async json<T>(
    path: string,
    method: "GET" | "PUT" | "POST" = "GET",
    body?: object,
    description?: string,
  ) {
    const response = await this.request(path, method, body, description);
    return (await response.json()) as T;
  }

  async choices(questionId: string | number, query: string) {
    const rows = await this.json<RemoteChoice[]>(
      `/questions/${questionId}/choices.json${query}`,
      "GET",
      undefined,
      `Pairwise choices for question ${questionId} fetch for analysis`,
    );
    return rows.map(decodeChoice);
  }
}

export const pairwise = new Pairwise();
