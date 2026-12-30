import type { Response } from "express";
import log from "../../utils/loggerTs.js";

export function userError(
  res: Response,
  context: string,
  error: unknown,
  status = 500,
) {
  const message = error instanceof Error ? error.name : "Unknown";
  log.error("User request failed", { context, status, message });
  res.status(status).send({ message });
}
export function registrationError(res: Response, error: unknown) {
  if (
    error instanceof Error &&
    error.name === "SequelizeUniqueConstraintError"
  ) {
    res
      .status(401)
      .send({ status: 401, message: error.name, type: "internal" });
    return;
  }
  userError(res, "register", error);
}
