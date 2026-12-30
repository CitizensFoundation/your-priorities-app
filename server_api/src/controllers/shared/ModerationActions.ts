import type { YpRequest } from "../../httpTypes.js";
import {
  getScope,
  allowed,
  moderationAction,
  moderationSelection,
  type ScopeKey,
} from "../../services/engine/moderation/scope.js";
import {
  getModeratedItems,
  countModeratedItems,
} from "../../services/engine/moderation/get_moderation_items.js";
import { moderate } from "../../services/engine/moderation/process_moderation_items.js";
import queue from "../../services/workers/queue.cjs";
import { action } from "./action.js";

export class ModerationActions {
  constructor(private readonly key: ScopeKey) {}
  private scope(req: YpRequest) {
    return getScope({ [this.key]: req.params[this.key] });
  }

  readonly processOne = action("Moderation", "one", async (req, res) => {
    const scope = this.scope(req);
    const selection = moderationSelection.safeParse({
      id: req.params.itemId,
      modelType: req.params.itemType,
    });
    const kind = moderationAction.safeParse(req.params.actionType);
    if (!selection.success || !kind.success) return res.sendStatus(400);
    if (!allowed(scope, kind.data)) return res.sendStatus(403);
    const changed = await moderate(scope, kind.data, [selection.data], false);
    res.sendStatus(changed ? 200 : 404);
  });

  readonly processMany = action("Moderation", "many", async (req, res) => {
    const scope = this.scope(req);
    const kind = moderationAction.safeParse(req.params.actionType);
    const items = moderationSelection.array().min(1).safeParse(req.body.items);
    if (!items.success || !kind.success) return res.sendStatus(400);
    if (!allowed(scope, kind.data)) return res.sendStatus(403);
    queue.add(
      "process-moderation",
      {
        type: "perform-many-moderation-actions",
        items: items.data,
        actionType: kind.data,
        [scope.key]: scope.id,
      },
      "critical",
    );
    res.send({});
  });

  private list(all: boolean) {
    return action("Moderation", "list", async (req, res) => {
      res.send(await getModeratedItems(this.scope(req), all));
    });
  }
  readonly flagged = this.list(false);
  readonly all = this.list(true);
  readonly count = action("Moderation", "count", async (req, res) => {
    res.send({ count: await countModeratedItems(this.scope(req)) });
  });
}
