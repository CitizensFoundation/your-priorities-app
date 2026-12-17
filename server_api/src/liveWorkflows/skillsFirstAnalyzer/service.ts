import { z } from "zod";
import { cohorts } from "./domain_filters.js";
import { getAnalysisTree, getAvailableAreas } from "./analysis_trees.js";
import { getColumnNames, getStatus } from "./db.js";
import { executeQuery } from "./query_engine.js";
import { NotFoundError } from "../services/errors.js";

const text = z.string().max(2000);
const scalar = z.union([text, z.number().finite(), z.boolean()]);
const list = z.array(scalar).max(10000);
const operation = z
  .object({
    eq: scalar.optional(),
    neq: scalar.optional(),
    in: list.optional(),
    not_in: list.optional(),
    include_values: list.optional(),
    exclude_values: list.optional(),
    contains: text.optional(),
    not_contains: text.optional(),
    starts_with: text.optional(),
    ends_with: text.optional(),
    gt: z.number().optional(),
    lt: z.number().optional(),
    is_null: z.boolean().optional(),
  })
  .strict();
const field = z.string().refine((k) => getColumnNames().includes(k));
const query = z
  .object({
    action: z.enum(["query", "preview", "status"]).optional(),
    free_text: text.optional(),
    value_search: text.optional(),
    filters: z
      .record(z.string(), z.union([scalar, operation]))
      .refine((f) =>
        Object.keys(f).every((k) =>
          k === "_cohort"
            ? typeof f[k] === "string" && Object.hasOwn(cohorts, f[k])
            : k === "_noLegalResearchForTitle"
              ? typeof f[k] === "boolean"
              : getColumnNames().includes(k),
        ),
      )
      .optional(),
    columns: z.union([z.literal("all"), z.array(field).max(100)]).optional(),
    sort: field.optional(),
    sort_direction: z.enum(["asc", "desc"]).optional(),
    limit: z.number().int().min(1).max(2000).optional(),
    offset: z.number().int().min(0).max(1000000).optional(),
    dedupe: z.union([z.boolean(), z.literal("source")]).optional(),
    aggregation: z
      .enum([
        "count",
        "count_unique",
        "distinct_values",
        "group_by",
        "min_value",
        "max_value",
      ])
      .optional(),
    aggregation_column: field.optional(),
    group_by: z.string().max(500).optional(),
  })
  .strict();

export type AnalyzerAction = "view" | "status" | "areas" | "tree" | "query";
export async function analyze(action: AnalyzerAction, input: unknown) {
  switch (action) {
    case "status":
      return getStatus();
    case "areas":
      return { areas: getAvailableAreas() };
    case "tree": {
      const area = z.string().max(80).parse(input);
      if (!getAvailableAreas().includes(area))
        throw new NotFoundError("Analysis area", area);
      return getAnalysisTree(area);
    }
    case "query":
      return executeQuery(query.parse(input));
    case "view":
      return true;
  }
}
