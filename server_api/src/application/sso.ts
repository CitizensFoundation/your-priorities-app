import type { RequestHandler } from "express";
import sso from "passport-sso";
import models from "../models/index.cjs";
import log from "../utils/loggerTs.js";

export const initializeSso: RequestHandler = (req, _res, next) => {
  if (
    ["/auth", "/login", "/logout", "saml_assertion"].some((part) =>
      req.url.includes(part),
    )
  ) {
    sso.init(req.ypDomain?.loginHosts, req.ypDomain?.loginProviders, {
      authorize: () => log.info("Bearer authentication requested"),
      login: models.User.localCallback,
    });
    req.sso = sso;
  }
  next();
};

export function samlAssertion(islandIs: boolean): RequestHandler {
  return (req, res) => {
    req.sso.authenticate(
      "saml-strategy-" + req.ypDomain.id,
      {},
      req,
      res,
      (error) => {
        if (res.headersSent) return;
        if (islandIs && (error || req.user?.DestinationSSN !== "6012101260"))
          return res.sendStatus(401);
        if (error === "customError")
          return res.render("samlCustomError", {
            customErrorHTML: req.ypDomain.configuration?.customSAMLErrorHTML,
            closeWindowText: "Close window",
          });
        if (error) return res.sendStatus(500);
        res.render("samlLoginComplete", {});
      },
    );
  };
}
