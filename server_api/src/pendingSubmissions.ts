import { Router, type RequestHandler } from "express";
import type models from "./models/index.cjs";
import { groupChanged, type ReviewedPost } from "./utils/savePostContribution.cjs";

// Keep replay on a separate path so a server without this guard cannot
// mistake a pending submission for an ordinary, unbound write.
export function pendingSubmissions(
  posts: RequestHandler, points: RequestHandler, Post: typeof models.Post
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
      // Report a moved post before the new group's access or voting settings
      // can obscure the reason for rejection. The save repeats this under lock.
      const reviewed: ReviewedPost = { id: postId, group_id: groupId };
      if ((!vote && target !== groupId) ||
          !await Post.findOne({ where: reviewed, attributes: ["id"] })) {
        groupChanged(res);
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
