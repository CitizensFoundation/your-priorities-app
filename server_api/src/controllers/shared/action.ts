import type { Response } from "express";
import type { ApiHandler, YpRequest } from "../../httpTypes.js";
import { collectionResponse } from "./collectionResponse.js";

type Handler = (req: YpRequest, res: Response) => Promise<unknown>;

/** Translate a failed database operation to the collection API's HTTP error. */
export function action(
  resource: string,
  context: string,
  handle: Handler,
): ApiHandler {
  const send = collectionResponse(resource);
  return async (req, res) => {
    try {
      await handle(req, res);
    } catch (error) {
      if (!res.headersSent) send(res, null, context, req.user, error);
    }
  };
}
