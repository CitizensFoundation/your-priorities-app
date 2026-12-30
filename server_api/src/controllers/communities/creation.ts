import { clientFields, type ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import queue from "../../services/workers/queue.cjs";
import { completed } from "../../utils/callback.js";
import { updateCommunityConfigParameters } from "./settings.js";
import { sendCommunityOrError } from "./responses.js";

export function updateIndex(communityId: number) {
  queue.add(
    "process-similarities",
    { type: "update-collection", communityId },
    "low",
  );
}

export function saveCommunity(create: boolean): ApiHandler {
  return async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const { hostname, website, in_community_folder_id, is_community_folder } =
        req.body;
      if (
        create &&
        hostname &&
        (await models.Community.findOne({
          where: { hostname },
          attributes: ["id"],
        }))
      ) {
        return res.send({ hostnameTaken: true, isError: true });
      }
      const fields = {
        name: req.body.name,
        access: models.Community.convertAccessFromRadioButtons(req.body),
      };
      const community = create
        ? models.Community.build({
            ...fields,
            domain_id: Number(req.params.domainId),
            user_id: req.user.id,
            hostname,
            website,
            ...clientFields(req),
          })
        : await models.Community.findByPk(req.params.id);
      if (!community) return res.sendStatus(404);
      if (!create) community.set(fields);
      community.description = req.body.description;
      community.in_community_folder_id =
        in_community_folder_id && in_community_folder_id != "-1"
          ? Number(in_community_folder_id)
          : null;
      community.is_community_folder =
        is_community_folder && is_community_folder != "-1"
          ? is_community_folder
          : null;
      if (hostname) community.hostname = hostname;
      updateCommunityConfigParameters(req, community);
      await community.save();
      updateIndex(community.id);
      if (create)
        await completed((done) =>
          community.updateAllExternalCounters(
            req,
            "up",
            "counter_communities",
            done,
          ),
        );
      // A failed image attachment must not leave a newly created community without an admin.
      const imageError = await completed((done) =>
        community.setupImages(req.body, done),
      ).catch((error: unknown) => error);
      if (create) await community.addCommunityAdmin(req.user.id);
      const collection = {
        collectionId: community.id,
        collectionType: "community" as const,
      };
      queue.add(
        "process-moderation",
        { ...collection, type: "estimate-collection-toxicity" },
        "high",
      );
      queue.add(
        "process-moderation",
        { ...collection, type: "collection-review-and-annotate-images" },
        "medium",
      );
      sendCommunityOrError(res, community, "setupImages", req.user, imageError);
    } catch (error) {
      sendCommunityOrError(
        res,
        null,
        create ? "create" : "update",
        req.user,
        error,
      );
    }
  };
}
