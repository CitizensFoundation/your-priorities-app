import type WebSocket from "ws";
import { Router } from "express";
import auth from "../authorization.cjs";
import { QuestionController } from "./allOurIdeas/QuestionController.js";
import { ReportController } from "./allOurIdeas/ReportController.js";
import { ChoiceController } from "./allOurIdeas/ChoiceController.js";
import { VotingController } from "./allOurIdeas/VotingController.js";
import { ModerationController } from "./allOurIdeas/ModerationController.js";
import { AssistantController } from "./allOurIdeas/AssistantController.js";
import { AnalysisController } from "./allOurIdeas/AnalysisController.js";

export class AllOurIdeasController {
  readonly path = "/api/allOurIdeas";
  readonly router: Router = Router();
  constructor(wsClients: Map<string, WebSocket>) {
    const assistants = new AssistantController(wsClients);
    const analysis = new AnalysisController(wsClients);
    this.router.get(
      "/:groupId",
      auth.can("view group"),
      QuestionController.showEarl,
    );

    this.router.put(
      "/:groupId/:type/start_report_creation",
      auth.can("edit group"),
      ReportController.exportXls,
    );

    this.router.get(
      "/:groupId/:jobId/report_creation_progress",
      auth.can("edit group"),
      ReportController.getXlsExportProgress,
    );

    this.router.get(
      "/:domainId/getAoiSiteStats",
      auth.can("view domain"),
      QuestionController.getAoiSiteStats,
    );

    this.router.post(
      "/:domainId/questions/throughDomain",
      auth.can("create community"),
      QuestionController.createQuestion,
    );

    this.router.post(
      "/:communityId/questions",
      auth.can("create group"),
      QuestionController.createQuestion,
    );

    this.router.put(
      "/:domainId/generateIdeas/throughDomain",
      auth.can("create community"),
      assistants.generateIdeas,
    );

    this.router.put(
      "/:communityId/generateIdeas",
      auth.can("create group"),
      assistants.generateIdeas,
    );

    this.router.put(
      "/:groupId/llmAnswerExplain",
      auth.can("view group"),
      assistants.llmAnswerExplain,
    );

    this.router.get(
      "/:domainId/choices/:questionId/throughDomain",
      auth.can("create community"),
      ChoiceController.getChoices,
    );

    this.router.get(
      "/:groupId/choices/:questionId/throughGroup",
      auth.can("view group"),
      ChoiceController.getChoices,
    );

    this.router.get(
      "/:communityId/choices/:questionId",
      auth.can("create group"),
      ChoiceController.getChoices,
    );

    this.router.post(
      "/:groupId/questions/:questionId/prompts/:promptId/votes",
      auth.can("view group"),
      VotingController.vote,
    );

    this.router.post(
      "/:groupId/questions/:questionId/prompts/:promptId/skips",
      auth.can("view group"),
      VotingController.skip,
    );

    this.router.post(
      "/:groupId/questions/:questionId/addIdea",
      auth.can("view group"),
      ModerationController.addIdea,
    );

    this.router.get(
      "/:groupId/questions/:wsClientSocketId/:analysisIndex/:analysisTypeIndex/analysis",
      auth.can("view group"),
      analysis.analysis,
    );

    this.router.put(
      "/:communityId/questions/:questionId/choices/:choiceId",
      auth.can("create group"),
      ChoiceController.updateChoiceData,
    );

    this.router.put(
      "/:domainId/questions/:questionId/choices/:choiceId/throughDomain",
      auth.can("create community"),
      ChoiceController.updateChoiceData,
    );

    this.router.put(
      "/:groupId/questions/:questionId/choices/:choiceId/throughGroup",
      auth.can("view group"),
      ChoiceController.updateChoiceData,
    );

    this.router.put(
      "/:communityId/questions/:questionId/choices/:choiceId/active",
      auth.can("create group"),
      ChoiceController.updateActive,
    );

    this.router.put(
      "/:domainId/questions/:questionId/choices/:choiceId/active/throughDomain",
      auth.can("create community"),
      ChoiceController.updateActive,
    );

    this.router.put(
      "/:communityId/questions/:questionId/name",
      auth.can("create group"),
      QuestionController.updateQuestionName,
    );

    this.router.put(
      "/:domainId/questions/:questionId/name/throughDomain",
      auth.can("create community"),
      QuestionController.updateQuestionName,
    );

    this.router.get(
      "/:groupId/content/:extraId/:questionId/translatedText",
      auth.can("view group"),
      ChoiceController.getTranslatedText,
    );

    this.router.get(
      "/:groupId/content/:extraId/translatedText",
      auth.can("view group"),
      ChoiceController.getTranslatedText,
    );
  }
}
