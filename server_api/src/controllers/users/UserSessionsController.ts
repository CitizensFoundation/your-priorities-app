import { setTimeout as delay } from "node:timers/promises";
import log from "../../utils/loggerTs.js";
import type { ApiHandler } from "../../httpTypes.js";
import { logoutFromSession } from "./logout.js";
import { getSessionUser } from "./details.js";
import { samlSettings } from "./saml.js";

export class UserSessionsController {
  static readonly login: ApiHandler = (req, res) => {
    req.sso.authenticate("local-strategy", {}, req, res, async (error) => {
      if (res.headersSent) return;
      if (error || !req.user) return res.sendStatus(401);
      try {
        const user = await getSessionUser(req.user.id, true);
        // Preserve the existing wait for the Redis session write.
        await delay(50);
        res.send(user);
      } catch (error) {
        log.error("Could not load login session", { error });
        res.sendStatus(500);
      }
    });
  };

  static readonly current: ApiHandler = async (req, res) => {
    try {
      if (!req.isAuthenticated() || !req.user)
        return res.send({ notLoggedIn: true, ...(await samlSettings(req)) });
      const { id, loginProvider, isSamlEmployee } = req.user;
      const [user, settings] = await Promise.all([
        getSessionUser(id, true),
        samlSettings(req),
      ]);
      res.send({
        ...user,
        ...settings,
        ...(loginProvider && { loginProvider }),
        ...(isSamlEmployee && { isSamlEmployee }),
      });
    } catch (error) {
      log.error("Could not load current session", { error });
      res.sendStatus(500);
    }
  };

  static readonly logout: ApiHandler = async (req, res) => {
    const oidc = req.ypDomain?.loginProviders?.find(
      (p) => p.provider === "oidc",
    );
    try {
      await logoutFromSession(req, res);
      if (req.sso && oidc?.endSessionURL) {
        req.sso.logout(
          oidc.name,
          { postLogoutRedirectUri: "/" },
          req,
          res,
          (error) => {
            if (error && !res.headersSent) res.sendStatus(500);
          },
        );
      } else res.sendStatus(200);
    } catch (error) {
      log.error("Could not log out", { error });
      res.sendStatus(500);
    }
  };
}
