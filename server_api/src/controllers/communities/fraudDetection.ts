import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";

export const isFraudDetectionEnabledForCommunity = async function (
  communityId: number,
) {
  const community = await models.Community.findOne({
    where: {
      id: communityId,
    },
    attributes: ["id", "configuration"],
  });

  if (!community) {
    return null;
  }

  return !!(
    community.configuration && community.configuration.enableFraudDetection
  );
};

export const ensureFraudDetectionEnabledForCommunity = async function (
  req: YpRequest,
  res: Response,
  communityId: number,
  context: string,
) {
  const enabled = await isFraudDetectionEnabledForCommunity(communityId);

  if (enabled === null) {
    res.sendStatus(404);
    return false;
  }

  if (!enabled) {
    log.warn("Fraud detection access denied because feature is disabled", {
      context,
      communityId,
      userId: req.user?.id,
    });
    res.sendStatus(403);
    return false;
  }

  return true;
};
