import type { Editable } from "./queries.js";
import type { YpRequest } from "../httpTypes.js";
import type { Attributes } from "./attributes.js";
import type { Domain, User } from "./instances.js";
import type { Done } from "./methods.js";
import type { BackendSequelize, Table } from "./types.js";

export interface SamlProfile {
  UserSSN?: string;
  Name?: string;
  FirstName?: string;
  LastName?: string;
  issuer?: string;
  "urn:mynj:userCode"?: string;
  "urn:mynj:pubEmpAgency"?: string;
  "urn:mynj:pubEmpEmail"?: string;
}

export interface OidcProfile {
  nationalRegisterId: string;
  name: string;
}

export interface FacebookProfile {
  identifier: string | number;
  email?: string;
  nameDisplay: string;
}

export type PasswordCallback = (
  error: unknown,
  user?: Pick<User,"id"> | false,
  info?: { message: string },
) => void;
type IdentityRequest = Pick<YpRequest, "ypDomain">;
type Serialize<P> = (
  profile: P,
  req: IdentityRequest,
  done: Done<Pick<User, "id">>,
) => void;

export interface IdentityMethods {
  serializeSamlUser: Serialize<SamlProfile>;
  serializeMyNJSamlUser: Serialize<SamlProfile>;
  serializeIslandIsSamlUser: Serialize<SamlProfile>;
  serializeOidcUser: Serialize<OidcProfile>;
  serializeFacebookUser(
    profile: FacebookProfile,
    domain: Domain,
    done: Done<Pick<User, "id">>,
  ): void;
  localCallback(
    req: YpRequest,
    email: string,
    password: string,
    done: PasswordCallback,
  ): void;
}

// Identity providers share the national-id lookup and the per-domain
// auto-registration rule. Keep each provider's profile mapping separate.
export function attachIdentityMethods(
  users: Table<"User">,
  db: BackendSequelize,
) {
  const attributes = [
    "id",
    "email",
    "description",
    "name",
    "facebook_id",
    "google_id",
    "profile_data",
    "github_id",
    "twitter_id",
    "ssn",
    "legacy_passwords_disabled",
  ] as const;

  async function electronicId(
    ssn: string | undefined,
    req: IdentityRequest,
    fields: () => Promise<Partial<Attributes["User"]>>,
    done: Done<Pick<User, "id">>,
  ) {
    if (!ssn) return done("customError");
    let user: Pick<User, "id"> | null;
    try {
      user = await users.findOne({ where: { ssn }, attributes });
      if (!user) {
        if (
          req.ypDomain.configuration?.doNotCreateElectronicIdUsersAutomatically
        )
          return done("customError");
        const profile = await fields();
        if (!profile.name) return done("customError");
        user = await users.create({
          ...profile,
          name: profile.name,
          ssn,
          status: "active",
          notifications_settings:
            db.models.AcNotification.defaultNotificationSettings,
        });
      }
    } catch (error) {
      return done(error);
    }
    done(null, user);
  }

  users.serializeSamlUser = (profile, req, done) => {
    if (profile.UserSSN) users.serializeIslandIsSamlUser(profile, req, done);
    else if (
      profile["urn:mynj:userCode"] ||
      profile.issuer === "https://my.state.nj.us/idp/shibboleth"
    )
      users.serializeMyNJSamlUser(profile, req, done);
    else done("Can't find SAML serialize handler");
  };

  users.serializeMyNJSamlUser = (profile, req, done) => {
    const agency = profile["urn:mynj:pubEmpAgency"];
    if (req.ypDomain.configuration?.forceSecureSamlEmployeeLogin && !agency)
      return done("customError");
    return electronicId(
      profile["urn:mynj:userCode"],
      req,
      async () => {
        let email = profile["urn:mynj:pubEmpEmail"]?.toLowerCase();
        if (
          email &&
          (await users.findOne({
            where: { email },
            attributes: ["id", "email"],
          }))
        ) {
          email = "my-nj-" + Math.floor(Math.random() * 999) + "." + email;
        }
        return {
          email,
          name: profile.FirstName + " " + profile.LastName,
          profile_data: { saml_show_confirm_email_completed: !email },
          private_profile_data: { saml_agency: agency, saml_provider: "MyNJ" },
        };
      },
      done,
    );
  };

  users.serializeIslandIsSamlUser = (profile, req, done) =>
    electronicId(
      profile.UserSSN,
      req,
      async () => ({
        name: profile.Name,
        private_profile_data: { saml_provider: "island.is" },
      }),
      done,
    );

  users.serializeOidcUser = (profile, req, done) =>
    electronicId(
      profile.nationalRegisterId,
      req,
      async () => ({
        name: profile.name,
        private_profile_data: { oidc_provider: "oidc" },
      }),
      done,
    );

  users.serializeFacebookUser = async (profile, _domain, done) => {
    let user: Editable<User, "id" | "facebook_id"> | null;
    try {
      const attributes = users.defaultAttributesWithSocialMediaPublicAndEmail;
      user = await users.findOne({
        where: { facebook_id: profile.identifier },
        attributes,
      });
      if (!user && profile.email) {
        user = await users.findOne({
          where: { email: profile.email },
          attributes,
        });
        if (user) {
          user.facebook_id = profile.identifier;
          await user.save();
        }
      }
      if (!user) {
        user = await users.create({
          email: profile.email,
          facebook_id: profile.identifier,
          name: profile.nameDisplay,
          status: "active",
          notifications_settings:
            db.models.AcNotification.defaultNotificationSettings,
        });
      }
    } catch (error) {
      return done(error);
    }
    done(null, user);
  };

  users.localCallback = async (_req, email, password, done) => {
    try {
      const user = await users.findOne({
        where: { email },
        attributes: ["id", "encrypted_password", "legacy_passwords_disabled"],
      });
      if (!user) return done(null, false, { message: "Incorrect username." });
      user.validatePassword(password, done);
    } catch (error) {
      done(error);
    }
  };
}
