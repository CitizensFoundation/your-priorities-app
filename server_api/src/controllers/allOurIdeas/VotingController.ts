import { createHash } from "node:crypto";
import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import log from "../../utils/loggerTs.js";
import { pairwise } from "./pairwise.js";

function tracking(req: YpRequest) {
  const {
    checksum_a,
    checksum_b,
    checksum_c,
    utm_source,
    utm_medium,
    utm_campaign,
    utm_term,
    utm_content,
    utm_referrer,
  } = req.query;
  return {
    user_agent_hash: createHash("sha256")
      .update(req.headers["user-agent"] || "")
      .digest("hex"),
    ip_address: req.ip,
    browser_id: checksum_a,
    fp: checksum_b,
    fp_confidence: checksum_c,
    utm_source,
    utm_medium,
    utm_campaign,
    utm_term,
    utm_content,
    utm_referrer,
  };
}

function promptResult(prompt: AoiPromptData, questionId: number) {
  const choice = (id: number) => `/questions/${questionId}/choices/${id}.json`;
  return {
    newleft: prompt.left_choice_text,
    newright: prompt.right_choice_text,
    left_choice_id: prompt.left_choice_id,
    left_choice_url: choice(prompt.left_choice_id),
    right_choice_id: prompt.right_choice_id,
    right_choice_url: choice(prompt.right_choice_id),
    appearance_lookup: prompt.appearance_id,
    prompt_id: prompt.id,
  };
}

function respond(type: "vote" | "skip"): ApiHandler {
  return async (req, res) => {
    const {
      question_id,
      direction,
      appearance_lookup,
      cant_decide_reason,
      time_viewed,
    } = req.body;
    if (type === "vote" && !direction)
      return res.status(422).send("Vote unsuccessful.");
    const visitor_identifier = req.user?.id ?? req.session.id;
    const input = {
      visitor_identifier,
      time_viewed: process.env.NODE_ENV === "test" ? 5 : time_viewed,
      appearance_lookup,
      tracking: tracking(req),
      ...(type === "vote"
        ? { direction }
        : { skip_reason: cant_decide_reason }),
    };
    const operation = type === "vote" ? "vote" : "skip.json";
    try {
      const prompt = await pairwise.json<AoiPromptData>(
        `/questions/${req.params.questionId}/prompts/${req.params.promptId}/${operation}`,
        "PUT",
        {
          question_id,
          [type]: input,
          next_prompt: {
            with_appearance: true,
            with_visitor_stats: true,
            visitor_identifier,
          },
        },
      );
      res.json(promptResult(prompt, question_id));
    } catch (error) {
      log.error(error);
      if (type === "vote") res.status(422).send("Vote unsuccessful.");
      else res.status(422).json({ error: "Skip failed" });
    }
  };
}
export class VotingController {
  static readonly vote = respond("vote");
  static readonly skip = respond("skip");
}
