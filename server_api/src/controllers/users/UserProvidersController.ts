import passport from "passport";
import { setTimeout as delay } from "node:timers/promises";
import type { ApiHandler } from "../../httpTypes.js";

function start(strategy: "facebook" | "oidc" | "saml"): ApiHandler {
  return (req, res) => {
    req.sso.authenticate(
      strategy + "-strategy-" + req.ypDomain.id,
      {},
      req,
      res,
      (error) => {
        if (error && !res.headersSent) res.sendStatus(500);
      },
    );
  };
}

function oidcCallback(audkenni: boolean): ApiHandler {
  return async (req, res) => {
    if (audkenni) await delay(200);
    req.sso.authenticate(
      "oidc-strategy-" + req.ypDomain.id,
      {},
      req,
      res,
      (error) => {
        if (res.headersSent) return;
        if (error) {
          const redirect = process.env.REDIRECT_AFTER_OIDC_ERROR_URL;
          if (redirect) return res.redirect(redirect);
          return res.sendStatus(500);
        }
        if (audkenni && process.env.REDIRECT_AFTER_AUDKENNI_URL)
          return res.redirect(process.env.REDIRECT_AFTER_AUDKENNI_URL);
        if (process.env.REDIRECT_TO_ROOT_AFTER_OIDC) return res.redirect("/");
        res.render("samlLoginComplete", {});
      },
    );
  };
}

export class UserProvidersController {
  static readonly facebook = start("facebook");
  static readonly audkenni = start("oidc");
  static readonly oidc = start("oidc");
  static readonly saml = start("saml");
  static readonly facebookCallback: ApiHandler = (req, res) => {
    req.sso.authenticate(
      "facebook-strategy-" + req.ypDomain.id,
      {},
      req,
      res,
      (error) => {
        if (res.headersSent) return;
        if (error) return res.sendStatus(500);
        res.render("facebookLoginComplete", {});
      },
    );
  };
  static readonly oidcCallback = oidcCallback(false);
  static readonly audkenniCallback = oidcCallback(true);
  static readonly google: ApiHandler = passport.authenticate("google", {
    scope: "https://www.google.com/m8/feeds",
  });
  static readonly github: ApiHandler = passport.authenticate("github");
  static readonly complete: ApiHandler = (_req, res) => res.sendStatus(200);
}
