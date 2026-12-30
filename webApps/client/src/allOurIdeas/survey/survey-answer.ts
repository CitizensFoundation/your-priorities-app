// Older surveys store a plain label, newer ones serialize a structured choice.
// Each choice needs its own fallback because the two formats can occur together.
export function surveyAnswer(text: string, choiceId: number): AoiAnswerToVoteOnData {
  const label = { content: text, choiceId };
  if (typeof text !== "string") throw new Error("Missing survey choice");
  if (!text.trimStart().startsWith("{")) return label;
  try {
    const value = JSON.parse(text);
    if (typeof value?.content !== "string") return label;
    return {
      content: value.content,
      choiceId: Number.isSafeInteger(value.choiceId) ? value.choiceId : choiceId,
      imageUrl: typeof value.imageUrl === "string" ? value.imageUrl : undefined,
      isGeneratingImage: value.isGeneratingImage === true,
    };
  } catch {
    return label;
  }
}
