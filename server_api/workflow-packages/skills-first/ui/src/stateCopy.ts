// State-aware copy. Wording about institutions (agency, reform programme,
// published report) comes from the state glossary that /api/status returns
// (data/state_glossary.json). Numbers in the copy are filled in from the live
// analysis counts, so the text follows whichever state's dataset is loaded.

import type { ReactiveControllerHost } from "lit";
import { fetchWithRetry } from "./api";
import type { AnalysisTree } from "./analysisTree";

export interface StateGlossary {
  code: string;
  name: string;                     // "New Jersey"
  short: string;                    // name in running text: "NJ"
  workforce: string;                // header: "New Jersey Civil Service"
  agency: string | null;            // "NJ Civil Service Commission"
  agency_abbr: string | null;       // "CSC"
  revision_program: string | null;  // reform behind cscRevised
  fetch_error: string;              // how rows with an `error` are described
  report: string | null;            // published report the notes quote
}

/** Wording for a state with no glossary entry: its name and nothing else. */
export function neutralGlossary(code: string, name: string): StateGlossary {
  return {
    code, name, short: name, workforce: "state jobs", agency: null, agency_abbr: null,
    revision_program: null, fetch_error: "fetch errors", report: null,
  };
}

let _glossary: StateGlossary = neutralGlossary("", "");
let _coverage: Record<string, number> | null = null;

/** Called once by App when /api/status arrives, before any analysis renders. */
export function setStateContext(g: StateGlossary, coverage: Record<string, number> | null): void {
  _glossary = g;
  _coverage = coverage;
}

export function glossary(): StateGlossary {
  return _glossary;
}

/** Distinct, error-free jobs with a recorded answer, including explicit negatives. */
export function coverageCount(field: string): number | undefined {
  return _coverage?.[field];
}

export function hasCoverage(field: string): boolean {
  return coverageCount(field) !== 0;
}

// ---------------------------------------------------------------------------
// Live counts across all analysis areas
// ---------------------------------------------------------------------------

export const ANALYSIS_AREAS = [
  "job_description_analysis",
  "occupational_license_analysis",
  "legal_research_analysis",
];

/** Step id → live count, plus `total` (analysed titles) and `errors`. */
export type Counts = Record<string, number>;

const _trees = new Map<string, Promise<AnalysisTree>>();

/** All page caches are discarded together when the server stage stamp changes. */
export function loadTree(area: string): Promise<AnalysisTree> {
  let p = _trees.get(area);
  if (!p) {
    p = fetchWithRetry(`./analysis-tree/${area}`).then((r) => {
      if (!r.ok) throw new Error(`API error: ${r.status}`);
      return r.json() as Promise<AnalysisTree>;
    });
    p.then(publishCounts, () => _trees.delete(area));
    _trees.set(area, p);
  }
  return p;
}

// Publish each successful tree, including retries after the initial preload.
// The header, Story and Analyst can all stay mounted while another area loads.
let snapshot: Counts | null = null;
const listeners = new Set<() => void>();
let started = false;

function publishCounts(tree: AnalysisTree) {
  const next: Counts = {
    ...snapshot,
    total: tree.total_non_error,
    errors: tree.total_jobs - tree.total_non_error,
  };
  const pending = [...tree.root_steps];
  while (pending.length) {
    const step = pending.pop()!;
    next[step.id] = step.count;
    pending.push(...step.children);
  }
  snapshot = next;
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (!started) {
    started = true;
    ANALYSIS_AREAS.forEach(loadTree);
  }
  return () => { listeners.delete(notify); };
}

/** Every connected view refreshes on a successful preload or retry. */
export class AnalysisCounts {
  private unsubscribe?: () => void;
  constructor(private host: ReactiveControllerHost) {
    host.addController(this);
  }
  hostConnected() {
    this.unsubscribe = subscribe(() => this.host.requestUpdate());
  }
  hostDisconnected() {
    this.unsubscribe?.();
  }
  get value() { return snapshot; }
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function percent(a: number, b: number): string {
  return `${(Math.round((a / b) * 1000) / 10).toLocaleString()}%`;
}

/** a out of b in words, written to sit in front of a plural noun:
 *  "almost one in five", "most", "about half of the", "1.2% of". */
export function shareInWords(a: number, b: number): string | null {
  if (b <= 0) return null;
  const r = a / b;
  if (r <= 0) return "none of the";
  if (r >= 1) return "all";
  if (r >= 0.95) return "almost all";
  if (r > 0.6) return "most";
  if (r >= 0.375) return r < 0.47 ? "almost half of the" : r <= 0.53 ? "about half of the" : "more than half of the";
  const n = Math.round(1 / r);
  if (n > 10) return `${percent(a, b)} of`;
  const target = 1 / n;
  const diff = Math.abs(r - target) / target;
  const q = diff <= 0.02 ? "about"
    : r < target ? (diff <= 0.05 ? "almost" : diff <= 0.15 ? "nearly" : "roughly")
    : (diff <= 0.05 ? "just over" : "more than");
  return `${q} one in ${WORDS[n]}`;
}

function ratio(spec: string, counts: Counts | null): [number, number] | null {
  const [a, b] = spec.split("/");
  const x = counts?.[a], y = counts?.[b];
  return typeof x === "number" && typeof y === "number" && y > 0 ? [x, y] : null;
}

/** Resolve one token; null means missing, "" means present but empty. */
function token(tok: string, counts: Counts | null): string | null {
  const g = _glossary;
  const [kind, arg] = tok.includes(":") ? [tok.slice(0, tok.indexOf(":")), tok.slice(tok.indexOf(":") + 1)] : [tok, ""];
  switch (kind) {
    case "state": return g.name || null;
    case "st": return g.short || g.name || null;
    case "agency": return g.agency;
    case "agencyAbbr": return g.agency_abbr;
    case "program": return g.revision_program;
    case "source": return g.agency ?? (g.name ? `${g.name} state` : null);
    case "jobs": {
      const n = counts?.[arg];
      return typeof n === "number" ? `${n.toLocaleString()} ${n === 1 ? "job" : "jobs"}` : null;
    }
    case "n":
    case "n?": {
      const v = counts?.[arg];
      return typeof v === "number" ? v.toLocaleString() : null;
    }
    case "pct": { const r = ratio(arg, counts); return r ? percent(r[0], r[1]) : null; }
    case "share":
    case "Share": {
      const r = ratio(arg, counts);
      const s = r ? shareInWords(r[0], r[1]) : null;
      return s && kind === "Share" ? s[0].toUpperCase() + s.slice(1) : s;
    }
    default: return null;
  }
}

function fillPart(part: string, counts: Counts | null, optional: boolean): string | null {
  let missing = false;
  const out = part.replace(/\{([^}]+)\}/g, (_, tok: string) => {
    const v = token(tok, counts);
    if (v == null || (optional && tok.startsWith("n?:") && counts?.[tok.slice(3)] === 0)) missing = true;
    return v ?? "";
  });
  return missing ? null : out;
}

/** Fill a copy template.
 *   {state} {st} {agency} {agencyAbbr} {program} {source}
 *   {n:id}        live count of a step (or `total`, `errors`)
 *   {jobs:id}     live count followed by "job" or "jobs"
 *   {n?:id}       the same, but a 0 drops the optional part it sits in
 *   {pct:a/b}     a as a share of b, "19.3%"
 *   {share:a/b}   a as a share of b in words; {Share:a/b} capitalised
 * A part in [[ ]] is optional: dropped when a token in it is missing or an
 * {n?:id} in it is 0. Returns null when a required token is missing, so the
 * caller can leave the text out. */
export function fillCopy(tmpl: string | undefined, counts: Counts | null): string | null {
  if (!tmpl) return null;
  let missing = false;
  const out = tmpl.split(/(\[\[.*?\]\])/).map((part) => {
    if (part.startsWith("[[") && part.endsWith("]]")) return fillPart(part.slice(2, -2), counts, true) ?? "";
    const v = fillPart(part, counts, false);
    if (v == null) missing = true;
    return v ?? "";
  }).join("");
  return missing ? null : out;
}
