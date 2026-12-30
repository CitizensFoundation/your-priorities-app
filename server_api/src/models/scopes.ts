import { Op, type FindOptions } from "sequelize";
import type { Attributes } from "./attributes.js";

function published(
  official_status: number | number[],
): FindOptions<Attributes["Post"]> {
  return {
    where: {
      official_status: Array.isArray(official_status)
        ? { [Op.in]: official_status }
        : official_status,
      deleted: false,
      status: "published",
    },
  };
}

// Sent summaries stay readable after an administrator hides an update.
const forSummary: FindOptions<Attributes["BulkStatusUpdate"]> = {
  where: { [Op.or]: [{ deleted: false }, { sent_at: { [Op.ne]: null } }] },
};

export const scopes = {
  Post: {
    open: published(0),
    not_open: published([-2, -1, 1, 2]),
    finished: published([-2, -1, 2]),
    successful: published(2),
    compromised: published(-991),
    failed: published([-2]),
    in_progress: published([-1, 1]),
  },
  BulkStatusUpdate: { forSummary },
} satisfies {
  [K in keyof Attributes]?: Record<string, FindOptions<Attributes[K]>>;
};

export type ScopeName<K extends keyof Attributes> =
  K extends keyof typeof scopes ? keyof (typeof scopes)[K] : never;
