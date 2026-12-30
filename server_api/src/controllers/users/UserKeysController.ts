import models from "../../models/index.cjs";
import randomstring from "randomstring";
import type { ApiHandler } from "../../httpTypes.js";
import { userError } from "./responses.js";

export class UserKeysController {
  static readonly create: ApiHandler = async (req, res) => {
    if (!req.user) return res.sendStatus(401);
    try {
      const user = await models.User.findByPk(req.user.id);
      if (!user) return res.sendStatus(404);
      for (let attempt = 0; attempt < 2; attempt++) {
        const apiKey = randomstring.generate(48);
        const exists = await models.User.findOne({
          where: { private_profile_data: { apiKey } },
          attributes: ["id"],
        });
        if (exists) continue;
        await user.update({
          profile_data: { ...user.profile_data, hasApiKey: true },
          private_profile_data: { ...user.private_profile_data, apiKey },
        });
        return res.send({ apiKey });
      }
      res.sendStatus(500);
    } catch (error) {
      userError(res, "createApiKey", error);
    }
  };
}
