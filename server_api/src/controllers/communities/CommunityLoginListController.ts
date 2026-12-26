import { createReadStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { createInterface } from "node:readline";
import type { Transaction } from "sequelize";
import type { ApiHandler } from "../../httpTypes.js";
import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { completed } from "../../utils/callback.js";
import { multerMultipartResolver } from "./uploads.js";

function getCommunity(id: string, transaction?: Transaction) {
  return models.Community.findByPk(id, {
    attributes: ["id", "configuration"],
    transaction,
    lock: transaction?.LOCK.UPDATE,
  });
}

export class CommunityLoginListController {
  static readonly count: ApiHandler = async (req, res) => {
    try {
      const community = await getCommunity(req.params.communityId);
      const id = community?.configuration?.ssnLoginListDataId;
      if (!id || id !== Number(req.params.ssnListId))
        return res.sendStatus(404);
      const item = await models.GeneralDataStore.findByPk(id);
      if (!Array.isArray(item?.data?.ssns)) return res.sendStatus(404);
      res.send({ count: item.data.ssns.length });
    } catch (error) {
      log.error("Could not count community login list entries", { error });
      res.sendStatus(500);
    }
  };

  static readonly clear: ApiHandler = async (req, res) => {
    try {
      const cleared = await models.sequelize.transaction(
        async (transaction) => {
          const community = await getCommunity(
            req.params.communityId,
            transaction,
          );
          const id = community?.configuration?.ssnLoginListDataId;
          if (!community || !id || id !== Number(req.params.ssnListId))
            return false;
          await models.GeneralDataStore.destroy({ where: { id }, transaction });
          await community.update(
            {
              configuration: {
                ...community.configuration,
                ssnLoginListDataId: null,
              },
            },
            { transaction },
          );
          return true;
        },
      );
      res.sendStatus(cleared ? 200 : 404);
    } catch (error) {
      log.error("Could not clear community login list", { error });
      res.sendStatus(500);
    }
  };

  static readonly upload: ApiHandler = async (req, res) => {
    try {
      await completed((done) => multerMultipartResolver(req, res, done));
      if (!req.file?.path) return res.sendStatus(500);
      const ssns: string[] = [];
      const lines = createInterface({
        input: createReadStream(req.file.path),
        crlfDelay: Infinity,
      });
      for await (const line of lines) {
        const digits = line.replace("-", "");
        if (/^\d{10}$/.test(digits)) ssns.push(digits);
      }
      const ssnLoginListDataId = await models.sequelize.transaction(
        async (transaction) => {
          const community = await getCommunity(
            req.params.communityId,
            transaction,
          );
          if (!community) return null;
          const previous = community.configuration?.ssnLoginListDataId;
          const item = await models.GeneralDataStore.create(
            { data: { ssns } },
            { transaction },
          );
          await community.update(
            {
              configuration: {
                ...community.configuration,
                ssnLoginListDataId: item.id,
              },
            },
            { transaction },
          );
          if (previous)
            await models.GeneralDataStore.destroy({
              where: { id: previous },
              transaction,
            });
          return item.id;
        },
      );
      if (!ssnLoginListDataId) return res.sendStatus(404);
      res.send({ ssnLoginListDataId, numberOfSsns: ssns.length });
    } catch (error) {
      log.error("Could not upload community login list", { error });
      res.sendStatus(500);
    } finally {
      if (req.file?.path)
        await unlink(req.file.path).catch(() =>
          log.warn("Could not clean up login list upload"),
        );
    }
  };
}
