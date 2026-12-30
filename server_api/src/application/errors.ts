import type { Application, ErrorRequestHandler, RequestHandler } from "express";
import airbrake from "../utils/airbrake.js";
import auth from "../authorization.cjs";
import log from "../utils/loggerTs.js";

export function reportError(error: unknown) {
  if (!airbrake) return;
  void airbrake
    .notify(error)
    .then((notice) => {
      if (notice.error) log.error("Airbrake error", { error: notice.error });
    })
    .catch(() => log.error("Could not send error report"));
}

export function installProcessHandlers() {
  if (process.env.NEW_RELIC_APP_NAME) {
    void import("newrelic").catch((error) =>
      log.error("Failed to import New Relic", { error }),
    );
  }
  process.on("uncaughtException", (error) => {
    log.error("Uncaught exception", error);
    reportError(error);
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    log.error("Unhandled rejection", { reason });
    reportError(reason);
    if (process.env.NODE_ENV !== "production") process.exit(1);
  });
}

// Avoid putting login credentials, invitation tokens and entire user
// records into access logs. Express supplies the route pattern on a match.
export const logRequest: RequestHandler = (req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    const level =
      res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info";
    log[level]("HTTP request", {
      component: "express",
      method: req.method,
      route: req.route?.path,
      status: res.statusCode,
      bytes: res.get("content-length") || 0,
      duration: Date.now() - start,
      ip: req.ip,
      ua: req.headers["user-agent"],
    });
  });
  next();
};

export function errorStatus(error: unknown) {
  if (error instanceof auth.UnauthorizedError) return 401;
  if (error instanceof Error && error.message.includes("Expected url like"))
    return 404;
  if (error && typeof error === "object" && "status" in error) {
    const code = Number(error.status);
    if (Number.isInteger(code) && code >= 400 && code < 600) return code;
  }
  return 500;
}

const onError: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = errorStatus(error);
  const details = {
    userId: req.user?.id,
    method: req.method,
    route: req.route?.path,
    errorStatus: status,
  };
  if (status >= 500) {
    log.error("Request failed", {
      ...details,
      error: error instanceof Error ? error.name : "Unknown",
    });
    reportError(error);
  } else log.warn("Request rejected", details);
  res.sendStatus(status);
};

export function mountErrors(app: Application) {
  app.use((_req, res) => {
    res.sendStatus(404);
  });
  app.use(onError);
}
