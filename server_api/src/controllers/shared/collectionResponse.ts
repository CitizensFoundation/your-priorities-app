import type { Response } from "express";
import log from "../../utils/loggerTs.js";

export function collectionResponse(name: string) {
  return function sendOrError(
    res: Response,
    record: unknown,
    context: string,
    user: unknown,
    error?: unknown,
    status?: number,
  ) {
    if (!error && record) {
      res.send(record);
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
    if (notFound) log.warn(name + " Not Found", details);
    else log.error(name + " Error", details);
    res.sendStatus(code);
  };
}
