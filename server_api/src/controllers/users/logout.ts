import type { Response } from "express";
import type { YpRequest } from "../../httpTypes.js";
import { completed } from "../../utils/callback.js";

export async function logoutFromSession(req: YpRequest, res: Response) {
  if (!req.session) return;
  await completed((done) => req.session.destroy(done));
  res.clearCookie(process.env.COOKIE_NAME || "yrpri.sid", { path: "/" });
}
