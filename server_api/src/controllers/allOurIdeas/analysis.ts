import { createHash } from "node:crypto";
import type {
  AiHelper,
  AnalysisCache,
} from "../../services/engine/allOurIdeas/aiHelper.js";
import type { Pairwise } from "./pairwise.js";

interface AnalysisInput {
  groupId: string;
  analysisIndex: string;
  analysisTypeIndex: string;
  requestId?: unknown;
  languageName?: unknown;
  redis: AnalysisCache;
}

interface AnalysisDependencies {
  client: Pairwise;
  load: (
    groupId: string,
  ) => Promise<{
    questionId?: number;
    analyses?: Pick<AoiSurveyAnalysisData, "ideasIdsRange" | "analysisTypes">[];
  } | null>;
  generate: (
    ...args: Parameters<AiHelper["getAiAnalysis"]>
  ) => Promise<unknown>;
  report: (error: unknown) => void;
}

async function getChoices(client: Pairwise, questionId: number, range: number) {
  const limit = Math.abs(range);
  let offset = 0;
  if (range < 0) {
    const question = await client.json<AoiQuestionData>(
      `/questions/${questionId}.json`,
      "GET",
      undefined,
      `Pairwise question ${questionId} fetch for analysis`,
    );
    offset = Math.max(
      question.choices_count - question.inactive_choices_count - limit,
      0,
    );
  }
  const choices = await client.choices(
    questionId,
    `?all=1&show_all=true&limit=${limit}&offset=${offset}`,
  );
  return choices.sort((a, b) => a.id - b.id);
}

export async function analyze(
  input: AnalysisInput,
  deps: AnalysisDependencies,
) {
  const { groupId, analysisIndex, analysisTypeIndex, requestId, redis } = input;
  if (
    requestId !== undefined &&
    (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(requestId))
  )
    return { code: 400, body: "Invalid analysis request ID" } as const;
  try {
    const config = await deps.load(groupId);
    if (!config) return { code: 404, body: "Group not found" } as const;
    const { questionId, analyses } = config;
    const target = analyses?.[parseInt(analysisIndex, 10)];
    const type = target?.analysisTypes[parseInt(analysisTypeIndex, 10)];
    if (!questionId || !target || !type?.contextPrompt)
      return { code: 404, body: "Configuration missing" } as const;
    const range = target.ideasIdsRange;
    const choices = await getChoices(deps.client, questionId, range);
    const ids = choices.map((choice) => choice.id).join("-");
    const promptHash = createHash("sha256")
      .update(type.contextPrompt)
      .digest("hex")
      .slice(0, 8);
    const language =
      typeof input.languageName === "string" && input.languageName
        ? input.languageName
        : "English";
    const key = `${questionId}_${analysisTypeIndex}_${ids}_${language}_${promptHash}_ai_analysis_v14`;
    const cachedAnalysis = await redis.get(key);
    if (!cachedAnalysis) {
      const token = `aoi-analysis-${analysisIndex}-${analysisTypeIndex}${requestId ? "-" + requestId : ""}`;
      const label = `${range < 0 ? "Bottom" : "Top"} ${Math.abs(range)} answers`;
      await deps.generate(
        questionId,
        type.contextPrompt,
        choices,
        key,
        redis,
        language,
        label,
        type.label,
        token,
      );
    }
    return {
      code: 200,
      body: { selectedChoices: choices, cachedAnalysis },
    } as const;
  } catch (error) {
    deps.report(error);
    return {
      code: 500,
      body: "An error occurred while processing the analysis request",
    } as const;
  }
}
