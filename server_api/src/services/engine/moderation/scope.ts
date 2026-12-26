import type { IncludeOptions } from "sequelize";
import { z } from "zod";
import models from "../../../models/index.cjs";
import type { ModerationJob } from "../../workers/jobTypes.js";

const id = z
  .union([z.number(), z.string().regex(/^[0-9]+$/)])
  .transform(Number)
  .pipe(z.number().int().positive());
export const moderationSelection = z.object({
  id,
  modelType: z.enum(["point", "post"]),
});
export const moderationAction = z.enum([
  "approve",
  "block",
  "anonymize",
  "delete",
  "clearFlags",
]);
export type Selection = z.infer<typeof moderationSelection>;
export type Action = z.infer<typeof moderationAction>;
const keys = ["groupId", "communityId", "domainId", "userId"] as const;
export type ScopeKey = (typeof keys)[number];
export type Scope = { key: ScopeKey; id: number };
export function getScope(options: Partial<ModerationJob>): Scope {
  const matched = keys.filter((key) => options[key] !== undefined);
  if (matched.length !== 1)
    throw new Error("Expected exactly one moderation scope");
  const key = matched[0];
  return { key, id: id.parse(options[key]) };
}
export function allowed(scope: Scope, action: Action) {
  return (
    scope.key !== "userId" || action === "delete" || action === "anonymize"
  );
}

/** The same required joins scope counts, reads and locked rows for changes. */
export function scopeInclude(
  { key, id }: Scope,
  details = false,
): IncludeOptions {
  if (key === "userId")
    return {
      model: models.User,
      where: { id },
      attributes: details ? ["id", "email"] : [],
      required: true,
    };
  const common = {
    required: true,
    attributes: details ? ["id", "name", "configuration"] : [],
  };
  const group: IncludeOptions = { ...common, model: models.Group };
  if (key === "groupId") return { ...group, where: { id } };
  const community: IncludeOptions = { ...common, model: models.Community };
  if (key === "communityId") community.where = { id };
  else community.include = [{ ...common, model: models.Domain, where: { id } }];
  return { ...group, include: [community] };
}
