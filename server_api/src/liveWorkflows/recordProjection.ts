import { createHash } from "node:crypto";
import { z } from "zod";
import { identifier } from "./schemas.js";
import { reviewedFinding } from "./skillsFirstAnalyzer/provenance.js";

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,79}$/);
const path = z
  .string()
  .max(250)
  .regex(/^[A-Za-z][\w]*(\.[A-Za-z][\w]*)*$/);
const label = z.string().trim().min(1).max(120);
const fields = z
  .array(
    z
      .object({
        key,
        path,
        label,
        nonempty: z.boolean().optional(),
        requires: path.optional(),
        itemFields: z.array(key).min(1).max(8).optional(),
        fallbackPath: path.optional(),
        rankedItem: z
          .object({
            field: key,
            order: z.array(label).min(1).max(30),
            whenAny: z
              .array(
                z
                  .object({
                    field: key,
                    equals: z.union([label, z.boolean()]),
                  })
                  .strict(),
              )
              .min(1)
              .max(8),
          })
          .strict()
          .optional(),
        excludeValues: z
          .object({
            path,
            values: z.array(z.string().min(1).max(120)).min(1).max(30),
          })
          .optional(),
      })
      .strict(),
  )
  .min(1)
  .max(80)
  .refine(
    (list) => new Set(list.map((f) => f.key)).size === list.length,
    "Duplicate field",
  );
export const packageViewSchema = z
  .object({
    component: key,
    label,
    version: z.number().int().positive(),
    compatibleVersions: z.array(z.string().max(80)).max(20).default([]),
    stages: z.array(identifier).min(1).max(100),
    recordType: key,
    identity: path,
    fields,
    filters: z.array(key).max(12),
    sorts: z.array(key).min(1).max(20),
    children: z
      .array(z.object({ recordType: key, path, label, fields }).strict())
      .max(12),
  })
  .strict()
  .refine(
    (v) =>
      [...v.filters, ...v.sorts].every((k) =>
        v.fields.some((f) => f.key === k),
      ) &&
      new Set([v.recordType, ...v.children.map((c) => c.recordType)]).size ===
        v.children.length + 1,
    "Invalid package view fields or record types",
  );

function at(value: unknown, path: string): unknown {
  const segments = path.split(".");
  function read(item: unknown, index: number): unknown {
    if (index === segments.length) return item;
    if (Array.isArray(item)) return item.map((entry) => read(entry, index));
    const key = segments[index];
    if (!item || typeof item !== "object" || !Object.hasOwn(item, key))
      return null;
    return read((item as Record<string, unknown>)[key], index + 1);
  }
  return read(value, 0);
}
function hasValue(value: unknown): boolean {
  return Array.isArray(value)
    ? value.some(hasValue)
    : value != null && value !== "";
}
function select(value: unknown, fields: YpPackageViewField[]) {
  return Object.fromEntries(
    fields.map((f) => {
      if (f.requires && at(value, f.requires) == null) return [f.key, null];
      let v = at(value, f.path);
      if (f.fallbackPath && !hasValue(v)) v = at(value, f.fallbackPath);
      if (f.rankedItem) {
        const { field, order, whenAny } = f.rankedItem;
        const matches = Array.isArray(v)
          ? v
              .filter((item) =>
                whenAny.some(
                  (condition) => at(item, condition.field) === condition.equals,
                ),
              )
              .map((item) => at(item, field))
          : [];
        return [f.key, order.find((level) => matches.includes(level)) ?? null];
      }
      if (v === true && f.excludeValues) {
        const raw = at(value, f.excludeValues.path);
        const normalize = (s: string) =>
          s.trim().toLowerCase().replace(/[’']/g, "");
        if (
          typeof raw === "string" &&
          f.excludeValues.values.some((s) => normalize(s) === normalize(raw))
        )
          return [f.key, false];
      }
      if (Array.isArray(v) && !f.nonempty) {
        const text = v
          .flat(Infinity)
          .filter(hasValue)
          .map((item) =>
            f.itemFields
              ? f.itemFields
                  .map((key) => at(item, key))
                  .filter(hasValue)
                  .join(": ")
              : typeof item === "object"
                ? JSON.stringify(item)
                : String(item),
          )
          .filter(Boolean);
        return [f.key, text.length ? text.join("\r\n|\r\n") : null];
      }
      const scalar =
        typeof v === "boolean" ||
        typeof v === "number" ||
        typeof v === "string";
      return [
        f.key,
        f.nonempty
          ? Array.isArray(v)
            ? v.length > 0
            : null
          : scalar
            ? v
            : null,
      ];
    }),
  ) as Record<string, YpViewValue>;
}

/** Read declared scalar fields from a verified stage. Package code never executes in the API. */
export function* projectRecords(
  view: YpPackageView,
  rows: unknown,
): Generator<YpViewRecord> {
  if (!Array.isArray(rows))
    throw new Error("Package view expects a record array");
  const seen = new Set<string>();
  for (const row of rows) {
    const recordId = at(row, "id");
    if (
      typeof recordId !== "string" ||
      !recordId ||
      recordId.length > 600 ||
      seen.has(recordId)
    )
      throw new Error("Package view requires distinct source record IDs");
    seen.add(recordId);
    const key = at(row, view.identity);
    // Keep the stored business and fallback namespaces disjoint, even for
    // inputs that contain our prefixes. Strip the tag for public display.
    const identity =
      typeof key === "string" && key.trim()
        ? "b:" + key
        : typeof key === "number" && Number.isFinite(key)
          ? "n:" + String(key)
          : "s:" + recordId;
    const data = select(row, view.fields);
    if (
      view.component === "skills-first" &&
      "isDegreeAbsolutelyRequired" in data
    ) {
      // Read the task on frozen views that predate the status field too.
      // A job-wide status can describe a different task entirely.
      const status = at(row, "analysis.mandatory.status");
      data.mandatoryStatus =
        status === "known" || status === "unknown" ? status : null;
      data.unverifiedDegreeDecision =
        status === "known" ? null : data.isDegreeAbsolutelyRequired;
      if (status !== "known") {
        data.isDegreeAbsolutelyRequired = null;
        data.degreeRequired = null;
      }
    }
    if (view.component === "skills-first" && "mandatoryDegreeLevel" in data) {
      // Whether a degree is mandatory and which degree it is come from
      // different tasks. Retain the qualifications even if ranking is unsafe.
      const status = at(row, "analysis.degrees.status");
      data.degreeExtractionStatus =
        status === "known" || status === "unknown" ? status : null;
      if (status != null && status !== "known")
        data.mandatoryDegreeLevel = null;
    }
    if (view.component === "skills-first" && "occupationalLicense" in data) {
      // Older saved records can predate the license task envelope. An
      // explicitly unresolved task overrides even a non-null raw answer.
      const status = at(row, "analysis.licenses.status");
      const unsupported = status != null && status !== "known";
      data.licenseStatus = unsupported
        ? "unknown"
        : status === "known"
          ? "known"
          : null;
      data.unverifiedLicenseDecision = unsupported
        ? (data.licenseRequired ??
          data.isLicenseRequired ??
          data.occupationalLicense)
        : null;
      if (unsupported) {
        data.occupationalLicense = null;
        data.licenseRequired = null;
        data.isLicenseRequired = null;
      }
    }
    yield {
      recordId,
      identity,
      recordType: view.recordType,
      parentRecordId: null,
      data,
    };
    for (const child of view.children) {
      const items = at(row, child.path);
      if (items == null) continue;
      if (!Array.isArray(items))
        throw new Error("Package view child source must be an array");
      for (const [index, item] of items.entries()) {
        const id = createHash("sha256")
          .update(JSON.stringify([recordId, child.recordType, index]))
          .digest("hex");
        const data = select(item, child.fields);
        if (
          view.component === "skills-first" &&
          child.recordType === "finding"
        ) {
          data.status = reviewedFinding(row, item) ? "known" : "unknown";
        }
        yield {
          recordId: id,
          recordType: child.recordType,
          parentRecordId: recordId,
          identity,
          data,
        };
      }
    }
  }
}
