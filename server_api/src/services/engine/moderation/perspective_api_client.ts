import axios from "axios";
import striptags from "striptags";

const endpoint =
  "https://commentanalyzer.googleapis.com/v1alpha1/comments:analyze";
const maxLength = 20480;

const fields = {
  TOXICITY: "toxicityScore",
  SEVERE_TOXICITY: "severeToxicityScore",
  IDENTITY_ATTACK: "identityAttackScore",
  THREAT: "threatScore",
  INSULT: "insultScore",
  PROFANITY: "profanityScore",
  SEXUALLY_EXPLICIT: "sexuallyExplicitScore",
  FLIRTATION: "flirtationScore",
  AFFINITY_EXPERIMENTAL: "affinityScore",
  COMPASSION_EXPERIMENTAL: "compassionScore",
  CURIOSITY_EXPERIMENTAL: "curiosityScore",
  NUANCE_EXPERIMENTAL: "nuanceScore",
  PERSONAL_STORY_EXPERIMENTAL: "personalStoryScore",
  REASONING_EXPERIMENTAL: "reasoningScore",
  RESPECT_EXPERIMENTAL: "respectScore",
} as const;
type Metric = (typeof fields)[keyof typeof fields];
export type Scores = Partial<Record<Metric, number>>;
export interface Analysis {
  attributeScores?: Record<string, { summaryScore?: { value?: number } }>;
}

export function moderationScores(result: Analysis): Scores {
  const metrics: Scores = {};
  for (const [key, metric] of Object.entries(fields)) {
    const value = result.attributeScores?.[key]?.summaryScore?.value;
    if (value !== undefined && Number.isFinite(value)) metrics[metric] = value;
  }
  return metrics;
}

export function analysisPayload(value: string, doNotStore = true) {
  const text = striptags(value);
  if (!text.trim()) throw new Error("text must not be empty");
  if (text.length > maxLength)
    throw new Error(
      `text must not be greater than ${maxLength} characters in length`,
    );
  return {
    comment: { text },
    requestedAttributes: Object.fromEntries(
      Object.keys(fields).map((key) => [key, {}]),
    ),
    doNotStore,
  };
}

export type Analyze = (
  text: string,
  doNotStore: boolean,
) => Promise<Analysis | undefined>;

export function perspective(key: string): Analyze {
  return async (text, doNotStore) => {
    const payload = analysisPayload(text, doNotStore);
    try {
      const response = await axios.post<Analysis>(endpoint, payload, {
        params: { key },
        timeout: 30000,
      });
      return response.data;
    } catch (error) {
      if (axios.isAxiosError<{ error?: { message?: string } }>(error)) {
        const reason = error.response?.data?.error?.message;
        if (reason?.includes("does not support request languages")) return;
        // Do not attach an Axios request containing the API key and user text to a failed job.
        throw new Error(
          "Perspective request failed (" +
            (error.response?.status ?? "network") +
            ")",
        );
      }
      throw error;
    }
  };
}
