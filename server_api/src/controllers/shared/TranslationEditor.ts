import type { YpRequest, ApiHandler } from "../../httpTypes.js";
import { action } from "./action.js";
import {
  contentId,
  TranslationError,
  type Scope,
} from "../../services/models/translation/editor.js";
import {
  translatedTexts,
  editText,
  editStructured,
} from "../../services/utils/translation_helpers.js";

export class TranslationEditor {
  constructor(private readonly kind: Scope["kind"]) {}

  private handle(
    run: (scope: Scope, req: YpRequest) => Promise<unknown>,
  ): ApiHandler {
    return action("Translation", "edit translations", async (req, res) => {
      try {
        const data = await run(
          { kind: this.kind, id: contentId(req.params.id) },
          req,
        );
        res.send(data);
      } catch (error) {
        if (error instanceof TranslationError)
          return res.status(error.status).send({ error: error.message });
        throw error;
      }
    });
  }
  readonly allTexts = this.handle((scope, req) =>
    translatedTexts(scope, req.query.targetLocale),
  );
  readonly update = this.handle((scope, req) =>
    editText(scope, req.body ?? {}),
  );
  readonly updateStructured = this.handle((scope, req) =>
    editStructured(scope.id, req.body ?? {}),
  );
}
