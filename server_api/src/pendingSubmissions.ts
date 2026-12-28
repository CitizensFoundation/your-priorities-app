import { Router, type RequestHandler } from "express";
import type { createVisiblePostGroupLookup } from "./utils/visiblePostGroup.cjs";
import { rejectDestination, type ReviewedPost } from "./utils/savePostContribution.cjs";

// Keep replay on a separate path so a server without this guard cannot
// mistake a pending submission for an ordinary, unbound write.
export function pendingSubmissions(
  posts: RequestHandler, points: RequestHandler, visiblePostGroup: ReturnType<typeof createVisiblePostGroupLookup>
) {
  const router = Router();
  router.use(async (req, res, next) => {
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
    if (vote || req.path.startsWith("/points/")) {
      const expected = req.get("X-YP-Pending-Group");
      const groupId = Number(expected);
      const target = Number(req.path.split("/")[2]);
      const postId = vote ? target : req.body?.postId;
      if (!Number.isSafeInteger(groupId) || groupId < 1 || expected !== String(groupId) ||
          !Number.isSafeInteger(postId) || postId < 1 ||
          (vote && req.body?.post_id !== postId)) {
        res.sendStatus(400);
        return;
      }
      // The point controller authorizes the URL group. Check access to the
      // actual post independently before revealing a destination conflict.
      const reviewed: ReviewedPost = {
        id: postId, group_id: groupId, visibleGroup: () => visiblePostGroup(req, postId),
      };
      const actual = await reviewed.visibleGroup();
      if (actual !== groupId || (!vote && target !== groupId)) {
        rejectDestination(res, actual);
        return;
      }
      res.locals.reviewedPost = reviewed;
    }
    next();
  });
  router.use("/posts", posts);
  router.use("/points", points);
  return router;
}
