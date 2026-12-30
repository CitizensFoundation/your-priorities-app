import type { Community, Domain } from "./models/instances.js";
import type { RedisClientType } from "@redis/client";
import type { Request, Response, RequestHandler } from "express";
import type sso from "passport-sso";

export type LoginProvider = YpLoginProvider;

export type RequestDomain = Domain & {
  loginHosts?: string[];
  loginProviders?: LoginProvider[];
};

export type RequestCommunity =
  | Community
  | {
      id: null;
      hostname: "not_found" | "not_found_or_domain_level";
    };

declare global {
  namespace Express {
    interface User {
      private_profile_data?:
        import("./models/documents.js").PrivateProfile | null;
    }
    interface Request {
      // The application passes the persisted Sequelize instance to Passport.
      logIn(
        user: Pick<import("./models/instances.js").User, "id">,
        done: (error?: unknown) => void,
      ): void;
      // Populated in the app middleware before mounting the API routers.
      ypDomain: RequestDomain;
      ypCommunity?: RequestCommunity;
      redisClient: RedisClientType;
      /** Group observed by the vote policy. The write must lock this same destination. */
      authorizedVoteGroupId?: number;
      sso: typeof sso;
      clientAppPath?: string;
      adminAppPath?: string;
      dirName?: string;
      useNewVersion?: boolean;
      disableNotification?: boolean;
    }
  }
}

declare module "express-session" {
  interface SessionData {
    useNewVersion?: boolean;
  }
}

// Named API parameters have one value. Express also supports wildcard arrays.
export type YpRequest = Request<Record<string, string>>;
export type ApiHandler = RequestHandler<Record<string, string>>;

/** Narrow the session before using its id in controllers that permit guests elsewhere. */
export function requireUser(
  req: Request,
  res: Response,
): req is Request & { user: Express.User } {
  if (req.user) return true;
  res.sendStatus(401);
  return false;
}

export function userSummary(user: Express.User | undefined) {
  if (!user) return null;
  const { id, name, email } = user;
  return { id, name, email };
}

/** The database requires both strings, including for requests without these headers. */
export function clientFields(req: Request) {
  return {
    user_agent: req.useragent?.source ?? "",
    ip_address: req.clientIp ?? req.ip ?? "",
  };
}
