import type { Application, Request } from "express";
import passport from "passport";
import models from "../models/index.cjs";
import type { User } from "../models/instances.js";
import type {
  FacebookProfile,
  OidcProfile,
  SamlProfile,
} from "../models/userIdentity.js";
import { completed, resultOf } from "../utils/callback.js";
import log from "../utils/loggerTs.js";

type Profile =
  | { id: number | string; provider?: undefined }
  | ({ provider: "facebook" } & (FacebookProfile | User))
  | ({ provider: "saml" } & SamlProfile)
  | ({ provider: "oidc" } & OidcProfile);

export interface SessionIdentity {
  userId: number;
  loginProvider: "email" | "facebook" | "saml";
}

async function registerLogin(req: Request, userId: number, loginType: string) {
  try {
    const user = await models.User.findByPk(userId, {
      attributes: ["id", "private_profile_data", "last_login_at"],
    });
    if (!user) return;
    await user.update({ last_login_at: new Date() });
    await completed((done) =>
      models.AcActivity.createActivity(
        {
          type: "activity.user.login",
          userId,
          domainId: req.ypDomain.id,
          communityId: req.ypCommunity?.id,
          object: {
            loginType,
            userDepartment: user.private_profile_data?.saml_agency ?? null,
            samlProvider: user.private_profile_data?.saml_provider ?? null,
          },
          access: models.AcActivity.ACCESS_PRIVATE,
        },
        done,
      ),
    );
  } catch (error) {
    // A metrics or queue failure must not invalidate a successful login.
    log.error("Could not record login", { userId, error });
  }
}

export async function serialize(
  req: Request,
  profile: Profile,
): Promise<SessionIdentity> {
  const provider = profile.provider;
  let userId: number;
  if (provider === "facebook" || provider === "saml" || provider === "oidc") {
    const user = await resultOf<Pick<User, "id">>((done) => {
      if (profile.provider === "facebook") {
        // Linking has already verified and saved the destination account.
        // Only raw provider profiles need a lookup by Facebook identifier.
        if ("identifier" in profile)
          return models.User.serializeFacebookUser(profile, req.ypDomain, done);
        if (
          profile instanceof models.User &&
          !profile.isNewRecord &&
          profile.facebook_id &&
          profile.loginProvider === "facebook"
        )
          return done(null, profile);
        done(new Error("Invalid linked Facebook user"));
      } else if (profile.provider === "saml")
        models.User.serializeSamlUser(profile, req, done);
      else models.User.serializeOidcUser(profile, req, done);
    });
    if (!user) throw new Error("Login did not return a user");
    userId = user.id;
  } else {
    userId = Number(profile.id);
    if (!Number.isSafeInteger(userId) || userId <= 0)
      throw new Error("Invalid login user ID");
  }
  await registerLogin(req, userId, provider ?? "email");
  // The web client and existing sessions use "saml" for both electronic
  // identity sign-ins. The activity retains the actual authentication protocol.
  return {
    userId,
    loginProvider: provider === "oidc" ? "saml" : (provider ?? "email"),
  };
}

export async function deserialize(identity: SessionIdentity) {
  const user = await models.User.findByPk(identity.userId, {
    attributes: [
      "id",
      "name",
      "email",
      "default_locale",
      "facebook_id",
      "twitter_id",
      "google_id",
      "github_id",
      "ssn",
      "profile_data",
      "private_profile_data",
    ],
    include: [
      { model: models.Image, as: "UserProfileImages", required: false },
      { model: models.Image, as: "UserHeaderImages", required: false },
    ],
  });
  if (!user) return false;
  user.loginProvider = identity.loginProvider;
  if (
    identity.loginProvider === "saml" &&
    user.private_profile_data?.saml_agency
  )
    user.isSamlEmployee = true;
  return user;
}

let configured = false;
export function mountPassport(
  app: Application,
  report: (error: unknown) => void,
) {
  app.use(passport.initialize());
  app.use(passport.session());
  // passport-sso installs its strategies on the process-wide Passport instance.
  if (configured) return;
  configured = true;
  passport.serializeUser<SessionIdentity, Request>((req, profile, done) => {
    // Passport exposes Express.User for both raw provider claims and users.
    serialize(req, profile).then((identity) => done(null, identity), done);
  });
  passport.deserializeUser<SessionIdentity>((identity, done) => {
    deserialize(identity).then(
      (user) => done(null, user as Express.User | false),
      (error) => {
        log.error("User deserialization failed", { userId: identity.userId });
        report(error);
        done(null, false);
      },
    );
  });
}
