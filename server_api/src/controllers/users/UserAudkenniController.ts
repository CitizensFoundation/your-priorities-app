import models from "../../models/index.cjs";
import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import { completed, resultOf } from "../../utils/callback.js";
import type { User } from "../../models/instances.js";
import { setTimeout as delay } from "node:timers/promises";
import { getSessionUser } from "./details.js";

export class UserAudkenniController {
  static readonly start: ApiHandler = async function (req, res) {
    try {
      const { phone, authenticator } = req.body;
      if (!phone || !authenticator) {
        res.status(400).send({ error: "missing_parameters" });
        return;
      }

      const { default: AudkenniRestService } =
        await import("../../services/auth/audkenniRestService.js");
      const service = new AudkenniRestService();

      const startData = await service.start();

      const callbacks = (startData.callbacks || []).map((cb) => {
        if (cb.type === "NameCallback") {
          cb.input[0].value = phone;
        } else if (cb.type === "ChoiceCallback") {
          const index = cb.output[1].value.indexOf(authenticator);
          cb.input[0].value = index >= 0 ? index : 0;
        }
        return cb;
      });

      if (!startData.authId)
        throw new Error("Missing Audkenni authentication id");
      await service.continue(startData.authId, callbacks);

      res.send({ pollId: startData.authId });
    } catch (error) {
      log.error("Error starting Audkenni REST login", { error });
      res.status(500).send({ error: "audkenni_start_failed" });
    }
  };

  static readonly continueLogin: ApiHandler = async function (req, res) {
    try {
      const { authId, callbacks } = req.body;
      const { default: AudkenniRestService } =
        await import("../../services/auth/audkenniRestService.js");
      const service = new AudkenniRestService();
      const data = await service.continue(authId, callbacks);
      res.send({
        authId: data.authId,
        callbacks: data.callbacks,
        tokenId: data.tokenId,
      });
    } catch (error) {
      log.error("Error continuing Audkenni REST login", { error });
      res.status(500).send({ error: "audkenni_continue_failed" });
    }
  };

  static readonly poll: ApiHandler = async function (req, res) {
    try {
      const authId = req.params.id;
      const { default: AudkenniRestService } =
        await import("../../services/auth/audkenniRestService.js");
      const service = new AudkenniRestService();
      const result = await service.poll(authId);

      if (!result.tokenId) {
        res.send({ pending: true });
        return;
      }

      const profile = result.profile || {
        nationalRegisterId: result.nationalId,
        name: result.name,
        provider: "oidc",
      };

      const user = await resultOf<Pick<User, "id">>((done) =>
        models.User.serializeOidcUser(profile, req, done),
      );
      if (!user)
        return res.status(500).send({ error: "audkenni_login_failed" });
      await completed((done) => req.logIn(user, done));
      await delay(50);
      try {
        res.send(await getSessionUser(user.id, true));
      } catch {
        res.status(500).send({ error: "audkenni_user_fetch_failed" });
      }
    } catch (error) {
      log.error("Error polling Audkenni REST login", { error });
      res.status(500).send({ error: "audkenni_poll_failed" });
    }
  };
}
