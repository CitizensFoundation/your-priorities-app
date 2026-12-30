import log from "../../utils/loggerTs.js";
import { type ApiHandler } from "../../httpTypes.js";
import {
  UrlPreviewError,
  getUrlPreview,
  sanitizeUrlForLogging,
} from "../../services/urlPreviewService.js";
import { translateToObsFormat } from "./preview.js";

export class PointPreviewController {
  static readonly preview: ApiHandler = async function (req, res) {
    const startedAt = Date.now();
    const safeTarget = sanitizeUrlForLogging(req.query.url);

    try {
      const preview = await getUrlPreview(req.query.url);
      log.info("URL preview fetched", {
        context: "url_preview",
        userId: req.user ? req.user.id : null,
        target: safeTarget,
        finalTarget: sanitizeUrlForLogging(preview.finalUrl),
        redirectCount: preview.redirectCount,
        responseBytes: preview.responseBytes,
        durationMs: Date.now() - startedAt,
      });
      res.send(translateToObsFormat(preview.result));
    } catch (error) {
      const previewError =
        error instanceof UrlPreviewError
          ? error
          : new UrlPreviewError("PREVIEW_FETCH_FAILED", { cause: error });
      const logData = {
        context: "url_preview",
        userId: req.user ? req.user.id : null,
        target: previewError.safeTarget || safeTarget,
        code: previewError.code,
        redirectCount: previewError.redirectCount,
        durationMs: Date.now() - startedAt,
      };

      if (previewError.status >= 500) {
        log.error("URL preview failed", logData);
      } else {
        log.warn("URL preview rejected", logData);
      }
      res.status(previewError.status).send({
        error: {
          code: previewError.code,
          message: previewError.message,
        },
      });
    }
  };
}
