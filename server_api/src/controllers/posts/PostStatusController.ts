import models from "../../models/index.cjs";
import type { ApiHandler } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";
import { sendPostOrError } from "./responses.js";
import { loadPostWithScope } from "./scope.js";

export class PostStatusController {
  static readonly withoutEmails: ApiHandler = async (req, res) => {
    try {
      const post = await models.Post.findByPk(req.params.id, {
        attributes: ["id", "official_status"],
      });
      if (!post) return res.sendStatus(404);
      const status = parseInt(req.body.official_status);
      if (post.official_status !== status)
        await post.update({ official_status: status });
      res.sendStatus(200);
    } catch (error) {
      sendPostOrError(res, null, "status_change_no_emails", req.user, error);
    }
  };
  static readonly update: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const post = await loadPostWithScope(req.params.id);
      const group = post?.Group;
      const community = group?.Community;
      const domain = community?.Domain;
      if (!post || !group || !community || !domain) return res.sendStatus(404);
      const status = parseInt(req.body.official_status);
      const changed = post.official_status !== status;
      const userId = req.user.id;
      const change = await models.PostStatusChange.create({
        post_id: post.id,
        status_changed_to: changed ? String(req.body.official_status) : null,
        content: req.body.content,
        user_id: userId,
        status: "active",
        user_agent: req.useragent?.source,
        ip_address: req.clientIp,
      });
      await completed((done) =>
        models.AcActivity.createActivity(
          {
            type: "activity.post.status.change",
            userId,
            postId: post.id,
            postStatusChangeId: change.id,
            groupId: group.id,
            communityId: community.id,
            domainId: domain.id,
          },
          done,
        ),
      );
      if (changed) await post.update({ official_status: status });
      res.sendStatus(200);
    } catch (error) {
      sendPostOrError(res, null, "status_change", req.user, error);
    }
  };
}
