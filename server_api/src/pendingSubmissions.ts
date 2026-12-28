import { Router, type RequestHandler } from "express";

// Keep replay on a separate path so a server without this guard cannot
// mistake a pending submission for an ordinary, unbound write.
export function pendingSubmissions(posts: RequestHandler, points: RequestHandler) {
  const router = Router();
  router.use((req, res, next) => {
    const create = req.method === "POST" && /^\/(posts|points)\/[1-9]\d*$/.test(req.path);
    const vote = (req.method === "POST" || req.method === "DELETE") &&
      /^\/posts\/[1-9]\d*\/endorse$/.test(req.path);
    if (!create && !vote) {
      res.sendStatus(404);
      return;
    }

    // Only Passport supplies the author. The header is a precondition,
    // never a source of credentials or a replacement for controller access checks.
    const id = (req.user as { id?: number } | undefined)?.id;
    if (!req.isAuthenticated() || !id || !Number.isSafeInteger(id) || id < 1 ||
        req.get("X-YP-Pending-Owner") !== String(id)) {
      res.status(412).json({ code: "PENDING_OWNER_MISMATCH" });
      return;
    }
    next();
  });
  router.use("/posts", posts);
  router.use("/points", points);
  return router;
}
