import type { Community, Domain } from "./models/instances.js";
import type { RedisClientType } from "@redis/client";
import type { Request, Response, RequestHandler } from "express";
import type sso from "passport-sso";

export interface LoginProvider {
  name: string;
  provider: string;
  protocol: string;
  endSessionURL?: string;
  [option: string]: unknown;
}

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
        user: import("./models/instances.js").User,
        done: (error?: unknown) => void,
      ): void;
      // Populated in the app middleware before mounting the API routers.
      ypDomain: RequestDomain;
      ypCommunity?: RequestCommunity;
      redisClient: RedisClientType;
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
