import type { Response } from "express";
import log from "../../utils/loggerTs.js";

export function sendGroupOrError(
  res: Response,
  group: unknown,
  context: string,
  user: unknown,
  error?: unknown,
  status?: number,
) {
  if (!error && group) {
    res.send(group);
    return;
  }
  const notFound =
    status === 404 ||
    (error instanceof Error &&
      error.message.includes("invalid input syntax for type integer"));
  const code = notFound ? 404 : status || 500;
  const userId =
    user && typeof user === "object" && "id" in user ? user.id : undefined;
  const details = { context, userId, err: error, errorStatus: code };
  if (notFound) log.warn("Group Not Found", details);
  else log.error("Group Error", details);
  res.sendStatus(code);
}
