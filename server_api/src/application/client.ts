import express, {
  type Application,
  type Request,
  type RequestHandler,
} from "express";
import path from "node:path";
import index from "../controllers/index.js";

export function determineVersion(req: Request) {
  if (req.query.useNewVersion === "true") return true;
  if (req.query.useNewVersion === "false") return false;
  return (
    req.session?.useNewVersion ??
    req.ypDomain?.configuration?.useNewVersion === true
  );
}

export const selectVersion: RequestHandler = (req, _res, next) => {
  req.useNewVersion = determineVersion(req);
  if (req.session) req.session.useNewVersion = req.useNewVersion;
  next();
};

export const shortenedRedirects: RequestHandler = (req, res, next) => {
  for (const [prefix, target] of [
    ["/s/", "/survey/"],
    ["/g/", "/group/"],
    ["/c/", "/community/"],
  ]) {
    if (req.path.startsWith(prefix))
      return res.redirect(
        `${req.protocol}://${req.headers.host}${req.url.replace(prefix, target)}`,
      );
  }
  next();
};

const cacheControl: RequestHandler = (req, res, next) => {
  if (req.path.endsWith(".js")) {
    res.setHeader(
      "Cache-Control",
      "public, max-age=31536000, s-maxage=86400, stale-while-revalidate=86400",
    );
  } else if (/\.(png|jpg|jpeg|gif)$/.test(req.path)) {
    res.setHeader(
      "Cache-Control",
      "public, max-age=2592000, s-maxage=86400, stale-while-revalidate=86400",
    );
  } else if (req.path.endsWith(".json")) {
    res.setHeader(
      "Cache-Control",
      "public, max-age=43200, s-maxage=60, stale-while-revalidate=60",
    );
  }
  next();
};

export function mountStaticFiles(app: Application, root: string) {
  const base = path.join(root, "../webAppsDist");
  const client = path.join(base, "client/dist");
  const previous = path.join(base, "old/client/build/bundled");
  const admin = path.join(base, "old/translationApp/dist");
  app.use(cacheControl);
  app.get(["/sw.js", "/service-worker.js"], (req, res) => {
    res.setHeader(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
    );
    res.setHeader("Last-Modified", new Date().toUTCString());
    res.sendFile(
      path.join(req.path === "/sw.js" ? client : previous, req.path.slice(1)),
    );
  });
  const promotion = path.join(base, "old/promotion_app/dist");
  app.use("/promotion", express.static(promotion));
  for (const page of ["domain", "organization", "community", "group", "post"]) {
    app.use(`/promotion/${page}/*splat`, express.static(promotion));
  }
  for (const locale of ["en", "is"])
    app.use(
      `/promotion/locales/${locale}/*splat`,
      express.static(path.join(promotion, "locales", locale)),
    );
  const game = path.join(base, "land_use_game/dist");
  app.use("/land_use", express.static(game));
  app.use("/land_use/*splat", express.static(game));
  for (const locale of ["en", "is"])
    app.use(
      `/land_use/locales/${locale}/*splat`,
      express.static(path.join(game, "locales", locale)),
    );
  for (const dir of ["Assets", "ThirdParty", "Widgets", "Workers"])
    app.use("/" + dir, express.static(path.join(game, dir)));

  const modernFiles = express.static(client);
  const oldFiles = express.static(previous);
  const adminFiles = express.static(admin);
  app.use((req, res, next) => {
    req.adminAppPath = req.useNewVersion ? client : admin;
    req.clientAppPath = req.useNewVersion ? client : previous;
    if (req.path === "/" || req.path === "/index.html")
      return index(req, res, next);
    const serve = req.useNewVersion
      ? modernFiles
      : req.path.startsWith("/admin")
        ? adminFiles
        : oldFiles;
    serve(req, res, next);
  });
}
