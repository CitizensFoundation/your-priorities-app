import { Ajv, type ValidateFunction } from "ajv";
import { z } from "zod";
import { fingerprint, identifier } from "../schemas.js";
import { packageViewSchema } from "../recordProjection.js";

const schemaPath = z.string().regex(/^schemas\/[\w-]+\.json$/);
export const manifestSchema = z
  .object({
    id: identifier,
    name: z.string().min(1).max(160),
    assistantName: z.string().trim().min(1).max(80).optional(),
    view: packageViewSchema.optional(),
    version: z.string().min(1).max(80),
    runtime: z.literal("yp-live-workflow-v1"),
    sdkVersion: z.literal(1).default(1),
    instructions: z.literal("AGENTS.md"),
    graph: z.literal("graph.json"),
    inputSchema: schemaPath.optional(),
    outputSchema: schemaPath.optional(),
    modelRoles: z
      .array(identifier)
      .min(1)
      .max(20)
      .refine(
        (roles) =>
          roles.includes("default") && new Set(roles).size === roles.length,
        "Model roles must be unique and include default",
      )
      .default(["default", "review"]),
  })
  .passthrough();

// Older packages used "view" for arbitrary metadata. The execution contract
// preserves that metadata verbatim without treating it as a record view.
const executionSchema = manifestSchema.omit({ view: true });
function checkContractFiles<T extends z.infer<typeof executionSchema>>(
  files: Record<string, string>,
  manifest: T,
) {
  for (const file of [
    manifest.instructions,
    manifest.inputSchema,
    manifest.outputSchema,
  ])
    if (file && !files[file])
      throw new Error(`Missing package contract file: ${file}`);
  return manifest;
}

export function packageManifest(files: Record<string, string>) {
  return checkContractFiles(
    files,
    manifestSchema.parse(JSON.parse(files["manifest.json"])),
  );
}

export function executionManifest(files: Record<string, string>) {
  return checkContractFiles(
    files,
    executionSchema.parse(JSON.parse(files["manifest.json"])),
  );
}

/** Local draft-07 schemas only. No network resolution or custom executable keywords. */
export function packageValidators(
  files: Record<string, string>,
  approvedHash?: string,
) {
  const manifest =
    approvedHash && approvedHash === fingerprint(files)
      ? executionManifest(files)
      : packageManifest(files);
  const ajv = new Ajv({
    strict: false,
    allErrors: false,
    validateFormats: false,
  });
  const compile = (file?: string) =>
    file ? ajv.compile(JSON.parse(files[file])) : undefined;
  return {
    input: compile(manifest.inputSchema),
    output: compile(manifest.outputSchema),
  };
}
export function validateData(
  validate: ValidateFunction | undefined,
  value: unknown,
  label: string,
) {
  if (validate && !validate(value)) {
    const issue = validate.errors?.[0];
    throw new Error(
      `${label} does not match its package schema: ${issue?.instancePath || "/"} ${issue?.message ?? "invalid data"}`,
    );
  }
}
