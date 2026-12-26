import type { Application } from "express";
import type { RedisClientType } from "@redis/client";
import { RedisStore } from "connect-redis";
import session from "express-session";
import { express as useragentExpress } from "express-useragent";
import requestIp from "request-ip";
import bodyParser from "body-parser";
import compression from "compression";
import cors from "cors";
import { isbot } from "isbot";
import { rateLimit } from "express-rate-limit";
import { isBadBot, botsWithJavascript } from "../bot_control.js";
import nonSPArouter from "../controllers/nonSpa.js";
import { logRequest } from "./errors.js";

export function mountMiddleware(
  app: Application,
  redisClient: RedisClientType,
  root: string,
) {
  app.use((req, _res, next) => {
    req.redisClient = redisClient;
    req.dirName = root;
    next();
  });
  if (app.get("env") !== "development" && !process.env.DISABLE_FORCE_HTTPS) {
    app.use((req, res, next) => {
      if (!req.secure)
        return res.redirect("https://" + req.headers.host + req.url);
      next();
    });
  }
  app.use(logRequest);
  app.use(useragentExpress());
  app.use(requestIp.mw());
  app.use(bodyParser.json({ limit: "150mb", strict: false }));
  app.use(bodyParser.urlencoded({ limit: "150mb", extended: true }));
  if (process.env.ALLOWED_ORIGINS) {
    app.use(
      cors({
        origin: process.env.ALLOWED_ORIGINS.split(","),
        credentials: true,
      }),
    );
  } else {
    app.use(cors());
  }
  app.use(compression());
  app.set("views", root + "/views");
  app.set("view engine", "pug");

  const store = new RedisStore({ client: redisClient, ttl: 86400 });

  if (!process.env.SESSION_SECRET) {
    throw new Error("SESSION_SECRET is not set");
  }

  const cookieValues: session.CookieOptions & { autoSubDomain: boolean } = {
    autoSubDomain: true,
  };

  if (process.env.ALLOWED_ORIGINS) {
    cookieValues.sameSite = "none";
  }

  const sessionConfig = {
    store: store,
    name: "yrpri.sid",
    secret: process.env.SESSION_SECRET,
    resave: false,
    proxy: process.env.USING_NGINX_PROXY ? true : undefined,
    cookie: cookieValues,
    saveUninitialized: false,
  };

  if (app.get("env") === "production") {
    app.set("trust proxy", 3); // Trust three proxies
    sessionConfig.cookie.secure = true; // serve secure cookies
  }
  app.use(session(sessionConfig));
}

export function mountBotRoutes(app: Application) {
  const limit = rateLimit({
    windowMs: Number(process.env.RATE_LIMITER_WINDOW_MS) || 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMITER_MAX) || 30,
  });
  app.use((req, res, next) => {
    const ua = req.headers["user-agent"] || "";
    if (
      req.headers["content-type"] === "application/json" ||
      !req.originalUrl ||
      req.originalUrl.endsWith("/sitemap.xml") ||
      req.headers["x-api-key"] ||
      botsWithJavascript(ua) ||
      (!isbot(ua) && !isBadBot(ua))
    )
      return next();
    if (isBadBot(ua.toLowerCase())) {
      return limit(req, res, (error) =>
        error ? next(error) : nonSPArouter(req, res, next),
      );
    }
    nonSPArouter(req, res, next);
  });
}
