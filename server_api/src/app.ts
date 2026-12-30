// Capture Node's fetch dispatcher before the URL preview controllers load Undici.
import "./liveWorkflows/workflowDispatcher.js";
import express from "express";
import type { Server as HttpServer } from "node:http";
import { once } from "node:events";
import { createClient } from "redis";
import type { RedisClientType } from "@redis/client";
import type { WebSocket, WebSocketServer } from "ws";
import { WebSocketsManager } from "./webSockets.js";
import type { LiveWorkflowsController } from "./liveWorkflows/controller.js";
import models from "./models/index.cjs";
import log from "./utils/loggerTs.js";
import { normalizeRedisUrl } from "./utils/redisUrl.js";
import generateSitemap from "./utils/sitemap_generator.js";
import { anonymousInvitation } from "./application/anonymousInvites.js";
import {
  determineVersion,
  selectVersion,
  shortenedRedirects,
  mountStaticFiles,
} from "./application/client.js";
import { mountErrors, reportError } from "./application/errors.js";
import { mountMiddleware, mountBotRoutes } from "./application/middleware.js";
import { mountRoutes } from "./application/routes.js";
import { mountPassport } from "./application/sessions.js";
import { initializeSso } from "./application/sso.js";

export class YourPrioritiesApi {
  readonly app: express.Application = express();
  readonly port: number;
  httpServer?: HttpServer;
  ws?: WebSocketServer;
  readonly redisClient: RedisClientType;
  readonly wsClients = new Map<string, WebSocket>();
  webSocketsManager?: WebSocketsManager;
  private liveWorkflows?: LiveWorkflowsController;
  private readonly ready: Promise<void>;
  readonly determineVersion = determineVersion;

  constructor(port?: number) {
    this.port = port ?? (Number(process.env.PORT) || 4242);
    const url =
      process.env.REDIS_URL && normalizeRedisUrl(process.env.REDIS_URL);
    this.redisClient = createClient(
      url
        ? {
            url,
            pingInterval: 10000,
            ...(url.startsWith("rediss://") && {
              socket: { tls: true as const, rejectUnauthorized: false },
            }),
          }
        : {},
    );
    this.redisClient.on("error", (error) =>
      log.error("App Redis client error", error),
    );
    this.redisClient.on("ready", () => log.info("App Redis client is ready"));

    const app = this.app;
    mountMiddleware(app, this.redisClient, import.meta.dirname);
    app.use(shortenedRedirects);
    mountBotRoutes(app);
    app.use(models.Domain.setYpDomain);
    app.use(models.Community.setYpCommunity);
    app.use(selectVersion);
    app.get("/sitemap.xml", generateSitemap);
    mountPassport(app, reportError);
    app.use(anonymousInvitation);
    mountStaticFiles(app, import.meta.dirname);
    app.use(initializeSso);

    // The preview limiter loads its Redis scripts when the routes mount.
    // Connect first, and let callers await the same startup exactly once.
    this.ready = Promise.all([
      this.redisClient.connect(),
      models.initialization,
    ]).then(async () => {
      mountRoutes(app, this.redisClient);
      await this.initializeEsControllers();
      mountErrors(app);
    });
  }

  initialize(): Promise<void> {
    return this.ready;
  }

  private async initializeEsControllers() {
    if (process.env.YP_LIVE_WORKFLOW_ENABLED === "true") {
      const { createLiveWorkflowsController } =
        await import("./liveWorkflows/controller.js");
      this.liveWorkflows = await createLiveWorkflowsController();
      this.app.use(this.liveWorkflows.path, this.liveWorkflows.router);
    }
    const { AllOurIdeasController } =
      await import("./controllers/allOurIdeas.js");
    const { PolicySynthAgentsController } =
      await import("./agents/controllers/policySynthAgents.js");
    const { AssistantController } =
      await import("./agents/controllers/assistantsController.js");
    const { AgentTaskController } =
      await import("./agents/controllers/agentTaskController.js");
    for (const Controller of [
      AllOurIdeasController,
      PolicySynthAgentsController,
      AssistantController,
      AgentTaskController,
    ]) {
      const controller = new Controller(this.wsClients);
      this.app.use(controller.path, controller.router);
    }
  }

  async listen(): Promise<void> {
    const server = await this.setupHttpsServer();
    this.webSocketsManager = new WebSocketsManager(
      this.wsClients,
      this.redisClient,
      server,
      (socket, request) =>
        this.liveWorkflows?.acceptVmConnection(socket, request) ?? false,
    );
    this.ws = this.webSocketsManager.ws;
    await this.webSocketsManager.listen();
  }

  async setupHttpsServer(): Promise<HttpServer> {
    await this.initialize();
    const host = process.env.YOUR_PRIORITIES_LISTEN_HOST || "0.0.0.0";
    this.app.set("port", this.port);
    const server = this.app.listen(this.port, host);
    await once(server, "listening");
    this.httpServer = server;
    log.info("Your Priorities Platform API Server listening", {
      address: server.address(),
      env: process.env.NODE_ENV,
    });
    return server;
  }
}
