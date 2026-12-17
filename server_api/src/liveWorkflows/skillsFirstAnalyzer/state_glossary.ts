// Per-state wording for the UI, from data/state_glossary.json: agency names,
// the earlier reform programme behind `cscRevised`, and the published report
// the "From the report" notes quote. Numbers never live here; the UI computes
// them from the live analysis counts.
//
// A state without an entry gets neutral wording built from its name, so a new
// dataset never shows another state's institutions. Fields:
//   name              "New Jersey"
//   short             name in running text ("NJ"); defaults to name
//   workforce         header suffix ("New Jersey Civil Service"); default "state jobs"
//   agency            body that publishes the job descriptions, or null
//   agency_abbr       its abbreviation ("CSC"), or null
//   revision_program  earlier reform that revised job specs (column cscRevised), or null
//   fetch_error       how rows with an `error` value are described; default "fetch errors"
//   report            published report for this dataset, or null

import GLOSSARY_ALL from "./state_glossary.json" with { type: "json" };


export interface StateGlossary {
  code: string;
  name: string;
  short: string;
  workforce: string;
  agency: string | null;
  agency_abbr: string | null;
  revision_program: string | null;
  fetch_error: string;
  report: string | null;
}

export function getStateGlossary(code: string, name: string): StateGlossary {
  const e = (GLOSSARY_ALL as Record<string, Partial<StateGlossary>>)[code] ?? {};
  const n = e.name ?? name;
  return {
    code,
    name: n,
    short: e.short ?? n,
    workforce: e.workforce ?? "state jobs",
    agency: e.agency ?? null,
    agency_abbr: e.agency_abbr ?? null,
    revision_program: e.revision_program ?? null,
    fetch_error: e.fetch_error ?? "fetch errors",
    report: e.report ?? null,
  };
}

