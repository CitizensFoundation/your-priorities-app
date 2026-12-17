// The analysis tree as GET /api/analysis-tree/:area returns it.

export interface AnalysisStep {
  id: string;
  question: string;
  description: string;
  filters: Record<string, unknown>;
  display_filters?: unknown;
  count: number;
  parent_count: number | null;
  percentage: number | null;
  table_columns: string[];
  notes: string | null;
  combine_step_ids: string[] | null;
  subtract_step_ids: string[] | null;
  children: AnalysisStep[];
  db_count: number | null;           // the live DB count
  report_count: number | null;       // published report count (from report_numbers.json)
  report_label: string | null;       // e.g. "Published NJ report (pre-reconciliation)"
  reconciliation_delta: number | null; // null when the report population cannot be matched
}

export interface AnalysisTree {
  area: string;
  title: string;
  root_steps: AnalysisStep[];
  total_jobs: number;
  total_non_error: number;
  dataset_state?: string;
  dataset_state_name?: string;
  has_reconciliation?: boolean;
  /** Optional area-specific narrative (e.g. legal: how live counts relate to filters). */
  context?: string;
}
