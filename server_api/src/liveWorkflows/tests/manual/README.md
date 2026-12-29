# Skills First manual test

## Codex app-server upgrade checks

Run these from `server_api` to test fresh API-key sessions on a local machine with Docker. The first command is offline. The next three use the import-only key on the local test server and bill Codex. Each test creates its own workspace.

```sh
npm run test:live-workflows:codex-image -- --app-server-only
YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-create-group -- --live --app-server-only
YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-manual -- --live --case ui-features --drive --app-server-only --fixture-processing
YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:headless -- --live --case adapt-format --app-server-only --fixture-processing --config src/liveWorkflows/tests/manual/config.example.json --env ../.envForAgentDoNotViewOnlyImport
```

`--app-server-only` runs the Codex container under unprivileged runc without inner Docker. Omit it to exercise Sysbox. The browser and headless tests with `--fixture-processing` use live Codex for chat, file edits and workflow commands. Processing agents receive deterministic model responses. When `processingSimulated` is true, exclude the simulated ledger amounts from spending totals. Codex usage is estimated separately in `codex-usage.json`.

## Connector research and Firecrawl credits

`npm run test:live-workflows:connectors` runs an unattended, credential-free Chromium integration with disposable PostgreSQL and the processing container. It uses the real connector service with fixture Firecrawl HTTP responses and fixture models. The normal UI discovers and imports another Your Priorities group; revoking its actual membership blocks further imports. Both Skills First research stages search, retrieve a document, extract/review evidence and export citations into JSON, source URLs into the Excel legal research sheet and exact quotes into its review/provenance details. The test checks persisted per-agent credits, account balance rendering, reload, and disconnecting a connection while an accepted search settles. No external writes or live model calls occur. Graph bounds are arranged through the production graph API; normal connection/import/trial/download actions use the browser.

Screenshots, `research-results.xlsx` and `firecrawl-usage.json` are saved under `/tmp/skills-first-regression/run-*/connectors/`. This case also runs in `test:live-workflows:regression`.

The separate, explicitly opted-in live Firecrawl smoke makes **one search with two results and one observed-document request**, with no automatic retry and no paid model calls. A cached replay must not consume credits. It imports only `FIRECRAWL_API_KEY` from `.envForAgentDoNotViewOnlyImport` using the bounded, non-shell secret importer. The key never enters Playwright, the browser, screenshots or reports. It uses a disposable workflow and a fixture run to exercise the production connector/ledger services; it does not claim a real-model research-quality evaluation.

```sh
npm run test:live-workflows:firecrawl-manual -- --prepare
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:firecrawl-manual -- --live'
```

Evidence goes to `/tmp/skills-first-firecrawl/live-*/`: provider search/document responses, the ledger, an account-usage screenshot and `report.json`. The smoke reserves at most 16 credits across the two requests and caps estimated allocation at $0.10. The configured test rate is the user's $99 plan divided by the provider-reported plan credits, rounded up to whole microdollars. This is allocated subscription cost, not an additional invoice charge. Before/after account balances can include concurrent usage or delayed accounting; per-request returned `creditsUsed` is reported separately and is never inferred from a balance difference. Failed/unknown calls are retained for review rather than repeated.

In the product, Usage → Firecrawl credits shows persisted per-run/per-agent searches, documents, consumed and reserved credits, unresolved requests and dollar estimates at frozen binding prices. Admins can refresh the team credit balance and billing period. Reconciliation of a Firecrawl request requires a verified result with `creditsUsed` and a matching dollar charge. Historical requests without unit metadata remain labeled as legacy, rather than counted as zero credits.

The Policy Synth library has a companion `deepResearch/firecrawlSearchApi.ts` module alongside Google/Bing. `PS_SEARCH_PROVIDER=firecrawl` explicitly selects it; automatic selection preserves Google → Bing priority and uses Firecrawl when those keys are absent. `searchWithUsage()` returns provider-reported credits and request ID, and the adapter retains request usage including unknown outcomes. The live-workflow connector continues to use its server-side bounded gateway, so agent containers never receive the search key. Publishing the library module is separate from these local source changes.

## Automated regressions without provider credentials

From `server_api`, run:

```sh
sg docker -c 'npm run test:live-workflows:regression'
```

This runs three deterministic Chromium integration tests in sequence, each in a separate Node process and with its own disposable PostgreSQL database and workspace. All use the production group form, group router, workflow controller, VM broker, processing/parser containers, event stream and download endpoints. Codex and processing providers return local fixture responses; no credential file is imported, no paid provider is called, and Firecrawl responses in the connector case are injected locally. Your Priorities sign-in remains a seeded administrator fixture. These cases are separate from `npm test` because they require Docker and installed browser/runtime images; they can be run unattended on a suitably provisioned CI worker. Paid manual tests still require explicit live opt-in.

1. **New group to workbook:** create and configure Skills First through the normal UI, connect a fake key, exchange one scripted greeting, upload and preview two jobs, run the full default trial, and download JSON/CSV/Excel/Markdown. Verify all six stages, exactly 22 processing calls, per-agent ledger totals, source preservation, all eight analysis responses per job and all 76 master columns, beginning with Unique ID. Reload and verify saved results, immutable run settings, identical workbook bytes and no duplicate calls.
2. **Documents and upload failures:** upload and download actual PDF and DOCX fixtures, multiline/quoted Unicode CSV with leading-zero IDs, TSV, text and HTML. Check parsing in the real constrained container, immutable versions, deletion and VM cache removal. Malformed CSV/JSON/PDF/DOCX must fail preview and trial preparation with a useful error and no run or model charge. Empty and oversized uploads, a genuine mid-upload socket disconnect and storage-quota exhaustion must leave accurate storage accounting; freeing space must allow retry. The quota boundary is configured through the production API with tiny files because the admin UI uses whole GiB. All other normal file actions use the browser; raw HTTP requests test a declared size above 250 MiB without sending a body, and a disconnect while the server holds an upload reservation.

3. **Connectors and research:** import a Your Priorities group, revoke source access, run both research stages through fixture Firecrawl search/document responses, verify exported evidence and credit accounting, then disconnect during an accepted request. See the connector section above.

Each case prints its own directory under `/tmp/skills-first-regression/run-*/`, containing screenshots, browser checks and `report.json`. The lifecycle case also saves the browser-downloaded `skills-first.xlsx`, its copy downloaded after reload, `costs.json` and `value-verification.json`. All reported processing costs are explicitly simulated. The fixtures prove plumbing and invariants, not real-model analysis quality. Errors retain a screenshot and diagnostics; the harness removes its disposable resources on success and failure.

Prerequisites are the same as the offline manual harness: installed npm dependencies, Chromium, `postgres:16-alpine` and `yp-live-workflow/processing-runtime:1`. Rebuild the processing image after parser/runtime changes:

```sh
npm run build:live-workflows
sg docker -c 'docker build -t yp-live-workflow/processing-runtime:1 -f live-workflow-runtime/Dockerfile.processing live-workflow-runtime'
```

## Create a group and greet its assistant

The [group-creation executable](../groupCreation.browser.manual.ts) is an on-demand Chromium test of the normal **Create group → Live Workflow → Create live workspace → connect API key → chat** path. Unlike the other fixtures, it starts with no workflow group or workspace. It uses the production group form, group creation router, Sequelize models, authorization, group view and live-workflow UI. The test seeds a disposable administrator and parent community; Your Priorities sign-in, the full application shell and ChatGPT sign-in are separate tests. Unrelated moderation/analytics queue jobs are recorded locally without running workers.

```sh
# From server_api. Preparation reads no credentials and makes no provider calls.
npm run test:live-workflows:browser-create-group -- --prepare
sg docker -c 'npm run test:live-workflows:browser-create-group -- --offline'
# Explicitly request one paid Codex greeting:
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-create-group -- --live'
```

Add `--headed` to watch the browser. `--output` overrides `/tmp/skills-first-group-creation`; each invocation creates its own directory with six key screenshots, `browser-checks.json`, `chat.txt`, `codex-usage.json` and `report.json`. Failures preserve a screenshot and sanitized diagnostics. The command is never included in `npm test` or the ordinary browser suite.

The browser selects Live Workflow before saving and verifies that an unsaved group cannot create a workspace. It then configures Skills First on the connected test host, reloads the new group, takes operator control, connects the server-imported key and sends one greeting with a unique expected reply. A final reload verifies persisted chat, model, effort and speed; reopening group administration checks the saved group type and existing workspace. Independent checks verify the actual group row, creator membership/admin rights, the group's VM instructions, one workspace, an inaccessible unrelated group, zero processing calls and no duplicate Codex turns. Browser traffic stays local; the empty-logo placeholder is supplied locally, and no application API response is mocked.

Live mode defaults to **GPT-6 Luna, max reasoning, fast service**, configurable in [the example](group-creation.config.example.json). The greeting adapter allows one turn, uses a 4,096-token response bound, disables web search and uses a read-only sandbox; the driver allows five minutes for the reply. Both processing budgets are explicitly **$0**, and no agents or external connectors are run. Codex usage is reported separately at backend catalog prices; this is an estimate, not a combined dollar cap. The whole test has a 15-minute deadline and removes its disposable database and VM workspaces afterward.

The imported API key stays in the local test server. The browser submits only a public test marker, substituted solely on the same-origin login route for the newly created group's ID. `--env` overrides `.envForAgentDoNotViewOnlyImport`; only opted-in live mode imports it. Offline mode uses a scripted Codex transport, so it proves the UI/backend path without claiming model execution. Images must already be installed; rebuild the Codex image after changes to its pinned patch before live runs.

## Idaho CSV: five-job browser trial and 100-record estimate

Add `--research` to run **License and degree research** and **Education and statute research** between analysis and rewriting:

```sh
npm run test:live-workflows:browser-idaho -- --offline --drive --research --output /tmp/skills-first-idaho-research
YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-idaho -- --live --drive --research --env ../.envForAgentDoNotViewOnlyImport --output /tmp/skills-first-idaho-research
```

The live variant imports OpenAI and Firecrawl keys on the server, provisions an isolated Firecrawl binding, and reads the account balance before/after. The browser still uploads the CSV first and sends only the agent-name request. Codex builds the adapter and enables the research dependencies; credentials never enter the browser or VM. Research limits are two queries per round, three search results, four selected sources, three document retrievals of at most ten pages/60,000 characters per job/stage, and one follow-up round. Each research agent has a $0.50 per-parent cap. A separate 80-request ceiling and the existing cumulative $5 processing cap bound the pilot. Luna uses max reasoning and fast mode for Codex and processing. No bulk execution or automatic paid retries occur.

Planning and follow-up use focused search strings of at most 200 characters. An overlong model-generated query gets one budgeted formatting correction, with no retry of uncertain provider calls. Unused follow-up suggestions cannot discard retrieved evidence when no search rounds remain. Research synthesis preserves the original degree taxonomy with the selected jurisdiction and a single output schema. The test saves both research and spreadsheet diagnostics before failing an acceptance check; completed graph nodes and a downloadable workbook alone do not establish that all records passed.

Synthesis receives job identity and retrieved extractions, not the uploaded text or prior analyses. If extraction found no applicable quotes, the agent records unknown with the source gaps, skips paid synthesis/review and only searches again if an explicit follow-up allowance remains. This prevents the upload from being presented as a web citation. Results exposes each research stage's gaps, review issues, source quality and exhausted limits under **License and legal research → Research coverage**, including when there are no legal findings. `04-research-coverage.png` captures this view.

`research-report.json` contains per-agent actual credits, allocated plan cost, account snapshots, unknown findings and evidence checks. `research-sources.json` retains the settled retrievals so exact quotes can be audited after container cleanup. `agent-costs.csv` separates model costs and Firecrawl costs without counting them twice. `processing-ledger.json` preserves all returned receipts, including partial runs, before test cleanup. Use `--trial-budget-usd 4.7` (maximum 5) to reduce a new pilot's allowance when an earlier attempt already spent part of the testing budget. Dollar allocations use the supplied $99 plan divided by the provider's plan allowance; account balance changes can include unrelated activity. Research reports live under `analysis.research.licenses` and `analysis.research.education`, preserving the original `analysis.licenses` extraction. JSON/CSV/Excel checks verify the original findings, legal columns and review/provenance details. Missing manual/reference data remains unknown even after web research. The 100-record estimate is informational and stays unapproved; rejected records must be corrected before an eligible estimate.

The [Idaho executable](../skillsFirst.idaho.browser.manual.ts) is a separate, explicitly invoked browser test. It copies a local public Idaho classification CSV into `.live-workflow-manual/data/idaho/` (git-ignored), preserves the original bytes, and creates `idaho-first-100.csv` from the first 100 parsed records in their original order. Quoted multiline cells, Unicode, repeated class codes and leading zeros survive; the runner's row identities prevent repeated class codes from merging. `selection.json` records both checksums and the selected class codes. Actual Idaho data is never committed or required by the ordinary unit suite.

```sh
# From server_api. Preparation does not read keys or make provider calls.
npm run test:live-workflows:browser-idaho -- --prepare --source '/home/robert/Downloads/Idaho Classification CSV.csv'
sg docker -c 'npm run test:live-workflows:browser-idaho -- --offline --drive'
# Paid five-record trial only, when requested:
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-idaho -- --live --drive'
```

Add `--headed` to watch Chromium on the desktop. `--output` overrides the default `/tmp/skills-first-idaho`; every invocation uses a new `offline-*` or `live-*` directory. `--env` selects a credentials import file. The default is the repository-root `.envForAgentDoNotViewOnlyImport`, imported only in explicitly opted-in live mode. The key stays outside the browser and reports, using the same local manual login helper described below.

The first UI mutation is the CSV upload, **before login or chat**. After previewing the 100 rows and verifying an exact source download, the browser imports the test key and sends just: "Please process everything using these agents: Normalize records, Split and verify job levels, Analyze requirements, Check degree preferences, Rewrite and validate, Compare datasets, Compare license and education, Export results." Input inspection, deterministic adaptation, field preservation, jurisdiction, dependencies, trial defaults and spending controls come from the [package AGENTS.md](../../../../workflow-packages/skills-first/AGENTS.md), materialized into the VM as system instructions. No extra operational instructions are appended to the user's message. Codex must infer the Idaho format and create the adapter itself. The complete non-web graph runs: adapter → normalize → levels → all seven analysis tasks → check degree preferences → rewrite and independent review → both comparison stages → export. Reference comparison has no reference dataset, and license/education comparison has no researched education evidence: both must report unknown rather than inventing facts. The two research agents and external connections remain disabled. Evidence includes the short chat request screenshot and the frozen package instructions used by the run.

Live mode uses **Luna, max reasoning, fast service** independently for Codex and agents, at backend catalog prices. The trial samples **five original records across the first 100's description lengths**, including both extremes; it is not the first five rows. Processing concurrency is three and its hard cumulative cap is **$5**. The test uses one Codex turn (the harness permits at most two), with the existing response and item bounds and separately reported estimated cost. The 90-minute deadline cleans up the isolated group, database and VMs. No provider call is automatically replayed after an unknown outcome.

After the trial, the browser reviews Results and Usage, downloads every artifact, selects only the original 100-record upload and requests **Estimate full run**. It never clicks approval. Acceptance verifies a matching revision, zero bulk spending, five-parent coverage including split-job lineage, exact source fields, every analysis task, quote validity, reviewed rewrites, artifact checksums and reconciled costs. A model quality failure is a failed test, with its actual costs and downloaded outputs retained.

The output directory contains numbered screenshots (upload, running agents, completion, results, usage and the unapproved estimate or its rejection), the browser-saved JSON/CSV/Excel/Markdown artifacts, `idaho-trial-results.xlsx`, `quality-review.json`, `costs.json`, `agent-costs.csv`, `codex-usage.json`, frozen run snapshots, the generated adapter/graph, transcript and `report.json`. The primary Excel workbook is the **production artifact downloaded through the browser**, with a 76-column master (Unique ID first, isDegreeDesirable after isDegreeMandatory, all 74 reference columns retained) and separate license/legal sheets, documents and review provenance. `idaho-trial-diagnostics.xlsx` separately contains full result JSON, source/rewrite text, findings, agent costs and the seven analysis subtasks. Re-exporting already saved JSON locally uses the same production formatter without model calls. Subtask costs are included in the analysis agent's total, not additional charges. Deterministic and missing-reference stages are shown at zero model cost. Actual settled processing, unresolved reservations, projected 100-record processing and estimated Codex costs are labeled separately. Offline results and costs are explicitly simulated. This case does not execute the full 100-record batch.

If a record fails rewrite review, the product refuses to create an eligible bulk estimate. The test retains the Excel workbook, source revision, downloads, costs and review feedback **before** requesting that estimate and exits with a failure; it never relaxes the production guard or retries the paid trial. Reports may show a separate **informational projection** calculated from completed, reconciled spending. That projection includes failed attempts, is marked `approvalEligible: false`, and cannot authorize a run. The workbook and `quality-review.json` distinguish accepted rewrites from records needing clarification. A passing offline rehearsal does not establish that real model output will meet the quality checks.

`value-verification.json` separately traces settled analysis responses into the canonical nested memory, every master CSV/Excel cell, document fields and review details. It reports model-returned nulls separately from dropped or changed values, and checks false/zero values without treating them as blanks. The browser also compares each Results record and its displayed degree/license/reading-level fields with the downloads, saving `04-detailed-findings.png`. The final cleanup preserves the exact downloaded workbook bytes; local rendering is only a fallback if no browser download reached disk.

## Partner review: first ten Idaho records, all agents

If the paid run stops, preserve its archive and receipts. The test creates clearly labelled partial Excel/CSV/JSON files from the last completed stage when possible, without new provider requests; it keeps the browser test failed and reports unfinished agents. Partial recovery files are not browser-downloaded final results. `export-delivery.json` records their origin. Never resend the whole paid test automatically after a failure.

This separate on-command case leaves the five-record pilot unchanged. It uploads exactly the first ten parsed records, preserves repeated class codes and all original text, and asks Codex in browser chat to run all agents, including both Firecrawl research stages. No bulk run is created. The cumulative processing cap remains $5; Codex costs are separate. Research retains the configured per-record limits and $0.50 per-agent/per-parent caps, with an independent ceiling of 160 Firecrawl calls for ten records. Its two-hour deadline drains paid requests before cleanup; no automatic paid retry.

```sh
npm run test:live-workflows:browser-idaho-partner -- --prepare
sg docker -c 'npm run test:live-workflows:browser-idaho-partner -- --offline --drive'
# Paid run, only when explicitly requested:
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-idaho-partner -- --live --drive'
```

Each execution prints a directory under `/tmp/skills-first-idaho-partner/`. Zip its **`for-partners/`** subfolder: it includes production XLSX/CSV, canonical memory and full results, original ten-row input, screenshots, per-agent costs, stage/research coverage, completeness for all 76 columns, explicit contract issues and SHA-256 checksums. Single-part outputs are byte-identical browser downloads. If research produces multiple export parts, each part is verified and retained in `production-exports/`; the main workbook/CSV/JSON consolidate every record using the production formatter, without new model calls. `export-delivery.json` identifies this explicitly. Harness diagnostics, raw receipts and a recoverable source/stage archive remain outside that share folder. Offline outputs are conspicuously labelled simulated.

Execution success and partner-filter compatibility are separate results. The contract audit catches blank required degree/license decisions, disallowed consistency values and category spellings without substituting false or n/a for unknown evidence. Missing source metadata, conditional explanations, and absent WVU/manual comparison datasets are explained. All agents being enabled does not guarantee that web evidence supports a legal conclusion. Read `summary.json`, `README.txt`, `field-completeness.csv` and `contract-issues.csv` before importing the exports. The two header rows remain descriptions followed by Unique ID followed by the original 74 field names.

The share folder also includes `IDAHO-INPUT-ANALYSIS.md` and `input-source-profile.json`. The report profiles all source CSV records, identifies repeated qualifications in the ten selected rows, lists missing inputs that would improve analysis, and distinguishes those gaps from processing defects and unresolved research. Results and the workbook's Documents sheet separately show what the uploaded description states about degrees and licenses; "not stated" does not establish that an external requirement is absent. Evidence IDs preserve exact source quotations, while label normalization standardizes only reading-level and driver-license category spellings.

## First 50 Idaho jobs

### Resume a paused 50-job run

The first-50 browser command starts a new pilot and requests a new bulk estimate. To continue a paid run after the disposable test database has closed, start with the [local recovery handoff](../../../../.live-workflow-manual/results/idaho-50/RESUME.md). It lives alongside the private archives on the machine that ran the test and records which pilot and bulk checkpoint belong together. For the December 7 handoff, this read-only check verifies both archives, saved checkpoints and receipts from the repository root. It needs no credentials.

```sh
(cd server_api/.live-workflow-manual/results/idaho-50 && sha256sum --check --quiet RESUME.sha256)
```

Use the handoff to identify outstanding charges and the next unfinished stage. Rehearse restoration with provider calls disabled, retaining both run IDs, the frozen package, input, runtime, completed stages, per-record checkpoints and original budget. Compare the restored ledger with the final saved ledger before enabling live processing. The five-job baseline importer only accepts completed five-job trials. After another pause, save the new checkpoint in a separate persistent directory and update the handoff to point to it.

### Browse a saved Idaho checkpoint in the offline browser test

From `server_api`, run `npm run test:live-workflows:package-view` for the synthetic fixture. To exercise the saved Idaho 50 as well, pass its `private-run-archive` directory. This starts a temporary local PostgreSQL cluster and Chromium, checks group isolation, filters, distinct job counts and evidence drill-down, and removes the temporary database. It requires local PostgreSQL server binaries (`pg_config` or `PG_BINDIR`) and a Playwright Chromium installation. Screenshots are optional.

```sh
npm run test:live-workflows:package-view -- .live-workflow-manual/results/idaho-50/resume-A34RY2/private-run-archive --screenshots /tmp/skills-first-package-view
```

### Start a new 50-job run

Use the same input file and compare the `fixtureSha256` values in `input/selection.json` across runs. Each profile starts a fresh workflow. The browser uses standard service, the same selection rule, research limits and all processing stages. Two live searches may return different evidence. Compare matching source rows, citations and missing evidence alongside outcomes and cost.

| Profile | Codex | Processing |
| --- | --- | --- |
| `--profile luna-max` | GPT-6 Luna max | Only GPT-6 Luna max, including all checks, research, follow-ups and revisions |
| `--profile mixed` (default for profiled runs) | GPT-6.2 Sol high | The role map below with GPT-6.3 Astra xhigh for drafting and both research reviews |
| `--profile mixed-6.2` | GPT-6.2 Sol high | The previous model assignments with GPT-6.2 Astra xhigh in the three Astra roles |

From `server_api/`, prepare both inputs and model maps without importing credentials or requesting inference.

```sh
npm run test:live-workflows:browser-idaho-50 -- --profile luna-max --prepare
npm run test:live-workflows:browser-idaho-50 -- --profile mixed --prepare
```

Set `YP_WORKFLOW_MANUAL_PROCESSING_IMAGE` to use a separately tagged local processing runtime built from the current runner. This leaves older runtime tags available for restoring snapshots. Use `--offline --drive` in place of `--prepare` for a fully simulated browser rehearsal. Each execution creates a separate directory. Successful 50-job runs also create a tested ZIP beside `for-partners/` using the local `zip` and `unzip` commands. Only the partner files and their checksum manifest go into the archive. Rehearsal archives include `SIMULATED` in their filename. Keep private progress snapshots, ledgers and recovery archives outside the delivery.

Run `npm run test:live-workflows:browser-idaho-50 -- --offline --drive` from `server_api` to rehearse. The live command accepts `--live --drive --pilot-cap-usd AMOUNT --total-cap-usd AMOUNT` with `YP_WORKFLOW_MANUAL_LIVE=1`. Use `--app-server-only` on the local runc host.

Chromium uploads the first 50 records, requests a ten-record trial across input lengths, and checks the trial output before requesting the full estimate. The total cap covers both processing runs, including Firecrawl and the estimated cost of the completed Codex setup turn. Bulk approval requires the expected cost to fit the remaining balance. The browser rounds the available balance down to whole cents and submits it as a hard ledger limit. The upper forecast and submitted allowance are recorded in `bulk-estimate.json`; reservations can pause a run at its limit. The processing-only option `--processing-cap-usd` retains the upper-forecast check and accounts for Codex separately.

The first-50 profile accepts a reviewed original when all rewrite attempts end in a valid independent rejection. The Documents sheet retains the original, a blank accepted rewrite and the reviewer’s feedback. `flagged-originals.csv` identifies those cases. Malformed reviews and processing failures still block approval.

Live 50-job runs save their output under `server_api/.live-workflow-manual/results/idaho-50/`, which is outside Git and survives a reboot. The command prints the individual run directory. Its `for-partners/` folder contains the consolidated workbook, original downloads, input CSV, results, research and quality checks, model costs, screenshots and SHA-256 manifest. Use `--output` to choose another directory.

Passing `--env PATH` to the Idaho partner test selects the file’s `OPENAI_API_KEY` for Codex and the OpenAI processing agents. The private run report records the credential source and a read-only check of the configured model IDs. A confirmed missing model stops the live test before the pilot or Firecrawl requests begin. When the key restricts catalog reads, inference access is marked unverified.

The Idaho 50 development rehearsal records a timed-out Firecrawl follow-up as an evidence gap on the affected job. The partner README lists the job and query. On the same research nodes, `onSupplementalDocumentTimeout: "record_gap"` applies to every observed supplemental document in either round. The output lists the URL, request ID and any earlier search evidence. Unanswered documents leave an explicit gap. A confirmed provider receipt settles its reported credits. An ambiguous timeout retains its full reservation. The ledger holds the maximum possible charge until the provider charge can be reconciled. To exercise both the pilot and bulk paths with local provider fixtures, run `npm run test:live-workflows:browser-idaho-50 -- --offline --drive --simulate-followup-timeout`. This uses the connector’s 90-second deadline once in each run. Use `--simulate-document-timeout` for an HTTP 408 on the same supplemental PDF in the pilot and bulk runs.

### Reviewing a supplemental document HTTP 500

A Firecrawl HTTP 500 pauses processing and holds the maximum charge. For an eligible supplemental scrape with a nonempty excerpt from a settled search, an operator can review the failed request and authorize use of that excerpt. From the recovery harness, call `BudgetService.authorizeSupplementalDocumentRecovery` with the group ID, paused run ID, request ID and original receipt fingerprint. It records the evidence gap and retained charge together. Resume the same checkpoint with the original total cap. Replay reuses only the earlier excerpt and never resends the scrape.

The research result stays unknown. Frozen agents may describe the gap as a timeout. The receipt, coverage status and Idaho report identify HTTP 500. Settle the original hold once verified credit usage is available, either before or after replay.

### Recovering an uncertain model response

The provider waits up to 12 minutes and the host gateway waits up to 13 minutes. A timeout leaves the maximum cost reserved. The browser test stops and does not resubmit the request. Keep the private archive and any per-record checkpoints together. Verify the frozen source, input hashes, runtime image, model catalog, connector bindings and ledger before restoring a paused run.

If the operator explicitly approves a single replacement, the recovery harness can call `BudgetService.authorizeModelReplacement` with the group, paused run ID, original request ID and original receipt fingerprint. Replay the original request from the checkpoint. The gateway checks the request and price bound before replay.

If you recover the original response before the replacement is reserved, reconcile it with the verified charge and the response JSON containing the `content` string. Keep the model's output as text even if the text contains JSON. Replay then uses that response without another call. Empty content requires an `incompleteReason` string. If validation fails, the charge stays reserved and you can correct the response. A result of `null` settles only the charge and leaves the replacement authorized.

Once a replacement has its own reservation, replay follows that receipt even if the original response arrives later. The replacement is metered separately against the same limits. If the replacement also has an ambiguous outcome, recover its response before settling it to continue from the checkpoint. Settling the replacement with `null` records the charge and permanently blocks replay of that request. To retry, review the charges and start a new run. Count any outstanding original hold against the remaining allowance before approving bulk processing.

## Idaho first 100 with per-call model selection

Run from `server_api`. The fixture contains the first 100 parsed rows of the Idaho CSV in source order, including repeated class codes. Chromium uploads that file and sends one request to the Skills First Assistant. A ten-parent trial samples the upload by description length. The browser then requests a production bulk estimate for the same input, graph, model configuration and source revision. The bulk run processes **all 100** parents, including the ten sampled earlier. Allow for 110 parent executions, plus any legitimate level splits.

```sh
npm run test:live-workflows:browser-idaho-100 -- --prepare
npm run test:live-workflows:browser-idaho-100 -- --offline --drive
```

For a paid test, set `YP_WORKFLOW_MANUAL_LIVE=1`, use `--live --drive`, and supply both `--pilot-cap-usd <amount>` and `--processing-cap-usd <amount>`. The latter covers pilot and bulk combined, including Firecrawl's allocated cost. The browser approves the full run only when the pilot is eligible and its upper projection fits the remaining cap. Codex chat usage is estimated separately. The two research agents each have an $8 per-parent ceiling to accommodate the gateway's up-front token reservation. Firecrawl shares a ceiling of 1,760 search/scrape requests across the two runs. Use the printed directory under `/tmp/skills-first-idaho-100/` for screenshots, `bulk-estimate.json` and the `for-partners/` bundle. The partner workbook uses the existing delivery filename `idaho-trial-results.xlsx`. Check run mode and execution status in `summary.json`.

For a paid comparison on exactly the original ten rows, use `YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-idaho-model-pilot -- --live --drive --pilot-cap-usd AMOUNT`. This runs one trial with the same per-call profile and saves receipts under `/tmp/skills-first-idaho-model-pilot/`.

If Sysbox cannot start on the test host, the pricing pilot also supports `--app-server-only`. This runs the same live Codex image with standard runc, the current non-root UID/GID, all capabilities dropped, no new privileges and inner Docker disabled. The processing and Firecrawl paths are identical. The report records the Codex runtime used.

### Recommended starting profile

| Call | Model and effort | Reason for this assignment |
| --- | --- | --- |
| Codex chat, CSV adapter, graph configuration and trial request | GPT-6.2 Sol **high** | One tool-using coding turn can affect every record. Verify row identity, source fidelity and graph configuration after the turn. |
| Detect job levels | GPT-6.1 Terra **high** | The task is to identify named levels and exact supporting passages. |
| Verify a proposed level split | GPT-6.2 Sol **xhigh** | A missed exception or a duty assigned to the wrong child would propagate through every subsequent stage. |
| Check degree or credential preferences (standalone Q2a) | GPT-6.1 Terra **high** | One answer per verified job level. A true answer needs supporting passages from that level. |
| Extract education, degree evidence, stated licenses and barriers (four analysis calls) | GPT-6.1 Terra **high** | Each call has a narrow schema anchored to the uploaded text. Check exact evidence and explicitly missing values. |
| Decide mandatory degrees, substitutions and alternative paths; run the consistency checks | GPT-6.2 Sol **xhigh** | These two calls reconcile several earlier findings. A wrong mandatory/alternative decision changes partner filters. |
| Classify reading level; shorten overlong search queries when needed | GPT-6 Luna **max** | Both are bounded transformations. The Flesch–Kincaid grade itself is calculated locally. |
| Plan research, choose follow-up or gap queries, synthesize the findings | GPT-6.2 Sol **xhigh** | For both license and education/statute research, job and jurisdiction matching determine what conclusions the evidence supports. |
| Rank sources; extract exact passages from each retrieved source | GPT-6.1 Terra **high** | These calls repeat per round or page. Retain citation checks and escalate this role if the pilot misses relevant official sources or exceptions. |
| Independently review license and education/statute findings | GPT-6.3 Astra **xhigh** | Spend the highest rate at the decision most exposed to indirect title matches, proposed laws and unofficial summaries. Preserve uncertainty where evidence is incomplete. |
| Draft or revise a skills-first rewrite and independently verify each attempt | GPT-6.3 Astra **xhigh** for drafting and revisions, GPT-6.2 Sol **xhigh** for independent review | Compare the candidate with the original duties, exceptions and cited requirements each time. A rejected candidate includes its review feedback in the next attempt. |
| Compare with reference data; compare license and education research | GPT-6.2 Sol **xhigh** | Resolve disagreements across sources while retaining the underlying evidence. Each comparison runs only when its required evidence is present. |

The processing profile uses standard service and prices from the shared database seed. At ordinary context lengths the configured input/output dollars per million tokens are Luna $0.10/$0.50, Terra $1/$5, Sol $2/$10 and Astra $8/$40. Reasoning tokens share the output allowance. Different models can use different token counts, so a rate multiplier alone does not predict cost per job. Adapter execution, normalization, arithmetic scoring, export and spreadsheet joins are deterministic. Firecrawl has a separate credit ledger.

Evaluate the new profile against the earlier Luna-max run on matching source jobs with equivalent reference and retrieval evidence. For a clean comparison with the original ten, replay those same ten rows separately: the length-stratified pilot from the 100 can select different jobs. Review wrong degree/license decisions, invalid or missing citations, correctly preserved unknowns, split coverage, accepted rewrites, latency and settled cost per source parent. Use `model-profile.json` for the requested mapping, the per-role model costs in `summary.json`, and `agent-costs.csv` for trial versus bulk spending. Treat the profile as a starting hypothesis until evaluated against human-reviewed cases.

## Interactive browser test (run on command)

### Research rerun with saved analysis

`npm run test:live-workflows:browser-idaho -- --offline --drive --reuse-research --output /tmp/skills-first-idaho-reuse` rehearses a five-record non-web trial, then enables both research agents in their real settings dialogs and uses Data's reuse controls to restart from licenses. Use `sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-idaho -- --live --drive --reuse-research --output /tmp/skills-first-idaho-reuse'` only when a paid pilot is requested. This is opt-in and excluded from automatic suites.

The two trials share a cumulative $5 processing cap. Research has two queries per round, one follow-up round, three search results per query, four selected sources and three bounded documents per record/stage. Each research agent also has a $0.50 per-parent cap including model tokens, Firecrawl credits and pending reservations. An independent ceiling allows 80 paid Firecrawl requests across the case, with no retry. Codex is one setup turn, priced separately. There is no bulk approval.

The browser downloads both generations of production outputs. `baseline/` holds the original analysis and workbook; the root contains the research workbook, new cost/evidence reports, screenshots and `reuse-verification.json`. Verification follows analysis receipts to their original run, checks unchanged sampled IDs and stage checksums, verifies zero new upstream requests, and matches every research quote to the new run's settled retrieval. It checks all 76 output columns and per-record caps. Reused trials cannot support a discounted full-population estimate; the baseline estimate remains unapproved and applies only to its original non-web configuration.

Before disposable cleanup, `baseline-archive/` and `archive-<run-id>/` retain the source, input and intermediate stage bytes, frozen run, settled receipts and Codex usage; credentials and account/session records are excluded. To continue a paid pilot after a browser failure, explicitly invoke `--live --drive --resume-baseline /path/to/baseline-archive` with the usual live opt-in. This restores only a completed five-record non-web baseline into a new local fixture, verifies its checksums and upstream dependency fingerprints against the current runtime/models/connections, and counts historical processing against the cumulative cap. The browser enables research and starts the reuse run without another Codex setup or upstream model call. Historical and new Codex estimates are separate in `costs.json`. A changed runtime or upstream dependency fails restoration before paid calls. The offline reuse case deliberately starts with detached research nodes to exercise safe template reconnection.

The [interactive executable](../skillsFirst.browser.manual.ts) serves the real Lit workflow UI and waits for a person or a browser-control agent to use it. It is excluded from all automatic suites. Unless you explicitly add `--case ui-features --drive`, it never opens a browser, submits prompts, uploads files or starts processing automatically. Its simplest case is **API-key login → hello → upload one job description → ask Codex to run Skills First → download results**.

From `server_api`, in an interactive terminal:

```sh
npm run test:live-workflows:browser-manual -- --prepare
sg docker -c 'npm run test:live-workflows:browser-manual -- --offline'
# Paid run, only when explicitly requested:
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-manual -- --live'
```

Open the printed loopback URL in a real browser. The page provides two exact prompts, a download of the fictional [text fixture](fixtures/library-program-assistant.txt), and these steps:

1. Choose **Use imported test key** and check that the UI shows **OpenAI API key connected**.
2. Send the greeting and wait for Codex's reply.
3. Open **Data** and upload the text document using the file chooser.
4. Send the experiment prompt. Codex must inspect the data, validate the package and start exactly one one-record trial using the workflow CLI. Do not click **Run trial**.
5. Watch progress, then review **Results**. In **Data**, download and open the JSON, CSV, Excel and Markdown exports.
6. Press Enter in the terminal to verify and finish. Failed verification leaves the session available to finish missing steps. Ctrl+C stops and cleans up an incomplete test.

Live mode defaults to importing the repository-root `.envForAgentDoNotViewOnlyImport`, using the existing allowlisted importer. It does not display, source or execute the file. The local import button submits a public marker through the normal API-key form. Only the disposable manual server replaces that marker with its in-memory key, after checking the request origin. The actual key never enters the browser, browser-control tool arguments, chat, reports or source. It is encrypted in the disposable database and supplied to Codex through app-server RPC; inference sends it to OpenAI. The helper is never mounted by the production server. Offline mode uses a fake key through the same login/controller/resolver path and simulated model replies; it imports no real credentials.

The [browser config](browser.config.example.json) defaults both independent model choices to `gpt-6-luna`, `max` reasoning and `fast` service. It gives processing a $2 hard allowance. Codex is limited to two user turns and 32,768 output tokens per model response, with separately reported estimated costs; there is no per-turn dollar cap or combined Codex/processing dollar cap. Use `--config`, `--env` or `--port` to override settings; port 0 chooses a free loopback port. The entire interactive session has a 90-minute cleanup deadline. Existing Docker/PostgreSQL/processing images are required; live mode also needs the Codex image and Sysbox. No automatic image builds or pulls occur.

Evidence is saved under `.live-workflow-manual/results/browser-<mode>-<random>/`: `report.json`, incremental `codex-usage.json`, and verified output copies. Acceptance checks observe successful login, two chat requests, upload order and all four browser download deliveries **before** the verifier fetches its own copies. It also checks the completed five-stage trial, original text and IDs, quoted evidence, independent rewrite review, export checksums and settled usage. Pressing Enter confirms the operator reviewed the files saved by the browser; HTTP delivery alone does not prove they were opened. An incomplete test cannot report a pass.

Your Priorities user/group membership is a local fixture. API-key login is real in live mode; ChatGPT sign-in, public hosting and real Your Priorities account login remain separate tests. Product users can connect ChatGPT or save their own OpenAI key for Codex. Processing agents still use the workflow's configured provider credentials, independently of Codex login.

### Ten-job interactive batch case

Use `--case approved-bulk` for **messy upload → Codex creates an adapter and updates the graph → two-job degree/evidence trial → browser estimate and spending approval → pause → refresh → resume → review and downloads**. The original one-document case remains the default (`--case simple`). Neither case opens a browser or operates the UI automatically.

```sh
npm run test:live-workflows:browser-manual -- --prepare --case approved-bulk
sg docker -c 'npm run test:live-workflows:browser-manual -- --offline --case approved-bulk'
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-manual -- --live --case approved-bulk'
```

The fixed [ten-job recruitment export](fixtures/recruitment-batch.json) varies field order, duties, requirements and preferences. It includes required and preferred degrees, experience alternatives, an explicit license requirement and missing evidence. The browser page supplies the two prompts and exact steps. Codex adds `adapt-import` before normalize, exports standard input records and requests only evidence analysis through `analyze`; its degree prerequisite runs automatically. Rewriting, later analyses and external research are outside this case. Inspect the new node and dependencies in Agents, then review the trial in Results before approving bulk. Select only the original upload in Data and choose the scope through the analysis agent when requesting the estimate.

The [batch config](browser-bulk.config.example.json) requests Luna, max reasoning and fast service independently for Codex and processing, with **$5 total processing allowance across trial and bulk**. Codex remains limited to two user turns, with separate cost reporting; this is not a combined dollar cap. Bulk processes all ten jobs, including the two separately charged trial records. The browser operator must review the estimate and choose an approved cap within the remaining allowance. No approval or budget increase is automatic.

The manual harness holds acknowledgement of the batch's durable levels checkpoint, after all ten level calls settle, so the browser operator has time to use the real Pause button. A read-only notice shows when to pause. Refresh the page while paused, review saved chat and progress, then resume using the same approved cap. The harness never pauses/resumes itself or kills the container in this case. This verifies acknowledged UI controls and page refresh, not host restart or uncertain provider billing.

Review and search the final results, inspect quoted evidence and unknown findings, then download and open **adapted-jobs.json and results-0.json for each run** (four JSON documents, named with their run IDs). These targeted analyses do not run the full-pipeline CSV/Markdown export agent. Press Enter only after reviewing the browser-saved files. Verification requires observed browser login/chat/upload, trial review before approval, estimate/start/pause/refresh/resume order, final result search and all four downloads before the verifier's own reads. It checks source preservation, dependencies, both result sets, the generated adapter and graph revision, unchanged approval/checkpoint across resume, 36 accounted model calls, and zero repeated paid calls. Reports, verifier output copies, adapter source and graph are saved under `.live-workflow-manual/results/browser-bulk-<mode>-<random>/`. Save browser screenshots and downloaded files alongside the report when reviewing the case.

### Feature coverage and model comparison

Use `--case ui-features` for two short trials on the same fictional job description. Codex greets you, reads the upload, selects only evidence analysis (including its degree prerequisite), and starts the first trial. The browser operator then changes **Analyze requirements** from Luna to Sol in **Models & settings**, saves, refreshes, and starts the second trial using the UI. Only normalize, level detection, degrees and evidence run: **six processing calls total**, with no retries or bulk approval.

After the greeting, open the compact **Settings** button beside the chat composer to load the assistant model catalog and change model, reasoning effort and Standard/Fast speed. Saving closes the dialog. Refresh, reopen Settings, verify persistence, and restore the original values before sending the experiment prompt. The conversation keeps its session and this check adds no model calls. During an active turn, these controls save choices for the next turn. Steering retains the current turn's settings. If that turn ends while you are composing, the message stays in the editor. Select **Use draft for new turn** to enable a separate **Send** action. Chat messages keep their requested settings in replayable history. Processing agent selections and trial evidence are independent.

```sh
npm run test:live-workflows:browser-manual -- --prepare --case ui-features
sg docker -c 'npm run test:live-workflows:browser-manual -- --offline --case ui-features --drive'
# Explicit paid execution; imports the key on the server, never into the browser:
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:browser-manual -- --live --case ui-features --drive'
```

`--drive` runs the [on-demand Chromium driver](browserFeaturesDriver.ts). It operates the real UI and asserts its behavior; it does not mock network responses or change workflow state through direct API calls. Add `--headed` to watch its browser, or omit `--drive` for an interactive session using the page's checklist and terminal completion. The offline driver uses scripted providers with a short response delay to make live progress observable. The live driver uses the real Codex VM and processing providers. Neither invocation is part of `npm test` or the ordinary browser suite.

Coverage includes API-key login, the package's assistant name, chat rendering and replay after refresh, upload/preview/source download, graph Fit/zoom, live messages and agent filtering, keyboard popup access, read-only saved runs, cancelling edits, independent processing/review selections, max reasoning, a $4 agent cap, save/refresh persistence, immutable model history, targeted trial controls, result selection/comparison/model tables, evidence details, search, empty filters, pagination bounds, settled usage, package revision inspection, independent Codex settings, VM storage, both result downloads, and a narrow-screen model popup. The verifier checks actual ledger model IDs, source lineage, task dependencies, quoted evidence, frozen catalog prices, six settled calls and no outstanding reservations. The driver additionally opens and parses browser-saved documents and checks their byte counts and checksums. Interactive mode records operator confirmation of visual/file review separately from HTTP delivery evidence.

The [feature config](browser-features.config.example.json) keeps Codex and initial agents on Luna, with Sol exposed as `comparisonProcessingModel`. Both choices use max reasoning and fast service. The two trials share a **$5 processing ceiling**; Codex remains bounded to two user turns with separate usage/cost reporting. The alternative must be a different priced OpenAI model from the backend catalog. Existing simple/batch configs still expose one processing model.

Evidence is saved in `.live-workflow-manual/results/browser-features-<mode>-<random>/`: `report.json`, `codex-usage.json`, incremental `browser-checks.json`, five screenshots, `browser-downloads/`, and independent verifier copies under `trial-1/` and `trial-2/`. A driver failure writes `failure.png` and `browser-error.json`, stops without paid retries, and cleans up the disposable VM/database. This case focuses on comparing agent configurations; the existing approved-bulk case covers approval and pause/resume, and external connections and ChatGPT sign-in remain separate scenarios.

## Browser-free scenarios

Run the [headless manual suite](../skillsFirst.headless.manual.ts) before UI testing. It drives the HTTP API, persisted events and downloads directly, with a disposable PostgreSQL database, the real broker and isolated processing containers. No browser, Playwright installation or UI bundle is used.

| Case            | What it proves                                                                                                                                                                                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codex-trial`   | Upload two jobs; Codex inspects input through the VM CLI, validates and starts exactly one trial; all five stages complete; download JSON/CSV/Excel/Markdown; ask Codex for a follow-up summary without another run.                                                                                                                                                            |
| `mixed-records` | Three source jobs become four outputs, including two independently analyzed levels. Preferred degrees remain optional, experience alternatives survive, missing degree/license evidence remains unknown, and costs remain attributed to original records.                                                                                                                       |
| `run-controls`  | A one-microdollar analysis-node allowance pauses before dispatching that stage. Resume within the existing workspace cap preserves paid level-analysis results. Bulk drafting requires a trial, explicit spending approval is required, excessive caps are refused, graph edits invalidate approval, and trial allowances stay cumulative. This case does not start a bulk run. |
| `adapt-format`  | Codex reads an unfamiliar nested recruitment export, writes an `adapt-import` TypeScript agent and graph dependencies, exports standard job records, validates, then requests a two-record trial targeting `analyze` with `tasks: ["evidence"]`. Degree analysis is included automatically. Later analyses, rewriting and research must remain unexecuted.                      |
| `approved-bulk` | Ten varied nested jobs; Codex creates the adapter and starts a two-record degree/evidence trial. The test admin approves an estimated bulk run. After ten level calls settle and their checkpoint is saved, kill that processing container, observe a pause, resume the same approved run, and verify downloads and no repeated model requests.                                 |

The unfamiliar-format fixture has nested fields and differing field order, with duties, mandatory requirements and preferences in separate arrays. Keeping this example fixed makes failures reproducible. Its adapter is created inside the disposable workspace by Codex in live mode. The test checks immutable IDs, every original qualification passage, the saved adapter source/graph revision, the standard-format download and exactly four analysis calls (degrees plus evidence for each job). The offline operator is explicitly scripted and is not evidence of model capabilities.

From `server_api`:

```sh
npm run test:live-workflows:headless -- --prepare
sg docker -c 'npm run test:live-workflows:headless -- --offline'
# Select a single scenario with --case adapt-format (or any name above).
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:headless -- --live --env ../.envForAgentDoNotViewOnlyImport --config .live-workflow-manual/config.json'
```

The same independent Codex/processing model choices and backend prices described below apply. `trialBudgetMicros` is the **whole suite's processing ceiling**, divided equally across selected cases. The example $2 allowance gives each of five fresh workspaces at most $0.40. The format-adaptation case runs first. Cases run sequentially and stop on the first failure; there is no automatic paid retry or transfer of unused allowance. The run-control scenario deliberately approves a higher per-agent cap on resume, within its existing run/workspace allowance.

For `--case approved-bulk`, use a separate config (up to $5 processing). The fixed fictional fixture covers mandatory/preferred degrees, experience alternatives, a license requirement and unstated qualifications. Bulk processes **all ten records**, including the two trial records; reports separate trial charges from the ten-record estimate and actual cost. No sample-result reuse is claimed. The test admin approves the existing workspace allowance minus trial charges; if the estimate upper bound exceeds it, the case stops. Codex has no bulk-approval capability. A manual-only gate holds acknowledgement after a durable level checkpoint, verifies no unsettled reservation, then sends SIGKILL to the one owned processing container. The server and Codex VM stay running: this tests processing-container recovery, not host restart or ambiguous in-flight billing. Resume must preserve source, approval and checkpoint, change execution ID, and send only the twenty remaining analysis requests. JSON results and adapted inputs are downloaded for both runs. Major phases write `progress.json` for diagnostics if the harness is interrupted.

Codex API charges are separate from that processing ceiling. Only the three chat scenarios start Codex, with at most two user turns each, a twenty-minute deadline and 120-item limit per turn (including reasoning, messages and commands), a 32,768-token output setting per model response and web search disabled. These bounds are not a combined dollar cap. Unexpected approvals or model errors fail the case. Live mode uses the previously authorized manual API-key profile; production now also supports explicit, per-user API-key login for Codex; environment fallback remains disabled.

Each scenario saves a report, downloaded outputs, and (when applicable) two chat transcripts, activity counts and the generated adapter/graph under `.live-workflow-manual/results/headless-<mode>-<random>/`. The suite report totals processing usage, records incomplete scenarios and reports cleanup failures. No credential file is read during preparation or offline rehearsal. Offline processing usage is simulated ledger data; only a live run establishes provider cost and model behavior.

Codex usage is also saved incrementally to `codex-usage.json`, before the disposable database and VM are removed. Reports include input, cached-input, cache-write, output and reasoning token counts, per-response estimates, and `codexEstimatedCostMicros` for the suite. Replayed cumulative counters are deduplicated; reasoning tokens are already included in output and are not charged twice. Missing prices or incomplete usage are flagged instead of reported as zero. Codex costs are estimates using the requested tier and backend prices: app-server usage events do not establish the provider's actual applied tier. They are separate from the enforced processing allowance and are not an invoice.

Set `codexServiceTier` and `processingServiceTier` independently to `fast` for a faster paid test; both default to `regular`. The Codex adapter sends `serviceTier: "fast"`; processing maps the catalog's `inferenceType: "priority"` to OpenAI `service_tier: "priority"`. Fast processing selects the backend's priority prices and reserves at those rates. If the provider reports a standard-tier downgrade, settlement uses the backend's standard prices. The reports preserve applied processing tiers. Unsupported fast-tier requests fail without an automatic paid retry; selecting fast never lowers reasoning effort.

Processing also supports `processingServiceTier: "flex"`; Codex does not. The agent model picker groups the existing backend models into Standard, Flex and Priority entries, retaining distinct IDs such as `gpt-6-luna-flex` and `gpt-6-luna-priority`. You can also use these IDs directly in `processingModel`. Requests send the base API model with the selected `service_tier`. Runs save the chosen variant, prices and reasoning for each role, visible in the model inspector/history and Results. Changing a tier requires a new trial before bulk approval. Explicit `YP_LIVE_WORKFLOW_MODELS` catalogs still replace the defaults; tiered OpenAI entries must include their standard fallback prices and, when their ID differs from the provider model name, `apiModel`.

Flex is cheaper but can take longer or be temporarily unavailable. Reservations conservatively cover both the chosen and standard tariffs, and settlement uses the tier reported by OpenAI. A Flex HTTP 429 rejection settles at zero and is shown as a failure; replaying the same request does not call the provider again. Connection errors and other ambiguous outcomes retain their reservations. The gateway never automatically retries or switches a Flex request to Standard; choose a new run or a different tier explicitly.

Both Luna roles explicitly default to `max` reasoning. Set `codexReasoningEffort` and `processingReasoningEffort` independently in the manual config (`low`, `medium`, `high`, `xhigh`, or `max`). Reports retain both choices. In the product, group administrators set assistant defaults, the active operator can change model, effort and speed beside the chat composer, and operators can override an agent's effort from its graph inspector. Agent overrides apply to all model roles in that node and require OpenAI reasoning models. The backend catalog supplies the default when a node has no override. Effort is captured in the run snapshot and request identity; changing it invalidates trial evidence for bulk approval. The processing output bound is 65,536 tokens, including reasoning and final output, with both covered by the reservation and usage ledger. OpenAI calls can take up to twelve minutes; the VM gateway and runner allow additional time for the outcome and ledger settlement. A headless processing run has a 45-minute deadline. A terminal incomplete response with verified usage settles its charge and pauses with a specific reason; it cannot be replayed as a successful answer. Timed-out calls or missing usage retain their reservation. Neither case is automatically retried. Recovery waits beyond the provider and gateway deadlines before marking a still-reserved call unknown. Higher effort is a quality setting to evaluate, not a guarantee of correct output. Use an effort supported by the selected model.

## Original browser smoke case

This is the first real-account test case. It tests **hello → upload two job descriptions → Skills First trial → download results**. The executable is [skillsFirst.manual.ts](../skillsFirst.manual.ts); it is excluded from the ordinary unit suite.

[The fixture](fixtures/skills-first-jobs.json) contains two fictional, single-level jobs: Library Program Assistant and IT Support Technician. It uses the Skills First input fields `id`, `name`, `text`, `jurisdiction`, and `source`. These are test records, not vacancies or legal guidance. The unmodified package runs normalize → split levels → seven analyses → check degree preferences → rewrite and independent review → export. Research, Firecrawl, comparison and external writes remain disabled for this first case.

## Prepare and rehearse without credentials

From `server_api`:

```sh
npm run test:live-workflows:manual -- --prepare
sg docker -c 'npm run test:live-workflows:manual -- --offline'
```

Both commands leave `.envForImportOnly` unread. Preparation lists the fixture and requirements. Rehearsal uses deterministic Codex and processing responses, with the actual Lit UI, HTTP controller, PostgreSQL store/migration, VM WebSocket broker, package validation, isolated processing container, artifact persistence, SSE and browser downloads. It checks plumbing; fixture responses are not a model-quality evaluation.

Prerequisites: npm dependencies, Playwright Chromium, a running Docker daemon, and the existing `postgres:16-alpine` and `yp-live-workflow/processing-runtime:1` images. Live mode also needs `yp-live-workflow/codex-runtime:1` and `sysbox-runc`. The command builds the TypeScript VM modules. It never builds/pulls Docker images or starts the Docker daemon. The [runtime guide](../../../../live-workflow-runtime/README.md) covers those installations. Use `sg docker -c` only when your shell needs Docker group access.

## Run together after the key arrives

The default credential path is **repository-root `.envForImportOnly`**. Its supported entries are `OPENAI_API_KEY` or `PS_AGENT_OVERRIDE_OPENAI_API_KEY`. The importer reads the value into the test process without executing shell syntax, printing it, or importing other settings. An existing `YP_WORKFLOW_MANUAL_OPENAI_KEY` or `OPENAI_API_KEY` in the process takes precedence. No key is copied into source, reports, processing containers, or Docker command arguments. The Codex test connection receives its key through app-server RPC. Temporary Codex credentials are removed on shutdown. The import file is git-ignored and is not deleted by the harness.

Copy the non-secret [config example](config.example.json) to `server_api/.live-workflow-manual/config.json`. Both models default to `gpt-6-luna`. Change `codexModel` for the greeting and `processingModel` for Skills First independently; changing either leaves the other unchanged. The standard GPT-6 Luna, Sol and Astra processing models use the same [definitions](../../../agents/managers/openAiGpt6Models.ts) as the backend's `NewAiModelSetup`, including cached-input and cache-write prices. No prices need to be copied into the manual config, and the test does not start or connect to the application database. `YP_LIVE_WORKFLOW_MODELS`, if set, replaces this catalog just as it does in production; the selected processing model must have positive prices and use OpenAI. Do not put credentials in the JSON file.

Once the credentials and model choices are ready, run explicitly:

```sh
sg docker -c 'YP_WORKFLOW_MANUAL_LIVE=1 npm run test:live-workflows:manual -- --live'
```

Both `--live` and the opt-in variable are required before any credential import. `--env /absolute/path` and `--config /absolute/path` override file locations. `--headed` displays the automated Chromium window when a graphical session is available. The harness also prints a loopback URL that can be opened while the test runs.

The default live test uses an API-key profile for **both Codex chat and processing**. This profile is constructed only in the test executable through an in-process adapter dependency. For the interactive test above, the normal application login route and VM resolver handle the supplied key without this injection. A separate `--auth chatgpt` option waits up to ten minutes for the normal device-code login using the printed local URL; processing still uses the imported API key. API-key mode does not verify ChatGPT login.

## Cost and acceptance

The example gives processing a **$2 workspace and trial allowance**, with serial execution and two input records. The manual config accepts $0.10–$5; the production budget ledger reserves each call before dispatch and settles reported token usage. Model failures or exhausted allowances stop the test. There is no automatic budget increase, bulk approval, or whole-test retry. Single-level records normally use ten calls each; rewrite validation can add bounded retries.

The Codex greeting is separately billed in API-key mode, outside that processing allowance. The harness permits one greeting, configures a 4,096-token output limit, disables web search, requests no tools, and times out after five minutes. It does not claim a combined dollar cap for Codex plus processing. Processing has a 45-minute deadline to allow Luna's longer reasoning calls. Only the live run can establish actual model quality and costs.

The assertions require:

- A nonempty Codex reply delivered through the event stream and shown in chat.
- The uploaded file's checksum, preview record IDs, and denial of access through another group.
- Completion of all five enabled processing stages with settled usage within the allowance.
- Browser downloads of JSON, CSV, Excel and Markdown with matching filenames, byte counts and SHA-256 checksums.
- Both job IDs retained with the normal asset-version prefix, exact original text retained, all eight analyses present, all quoted evidence found in the original, nonempty proposed rewrites, and no per-record errors. `unknown` findings are allowed and counted.
- Results visible in the review UI and no browser JavaScript errors.

Reports, a results screenshot, greeting and downloaded exports are saved under the git-ignored `server_api/.live-workflow-manual/results/<mode>-<random>/`. A failed test exits nonzero and records status/progress/cost diagnostics. Reports omit account records and provider request/response dumps. Review the actual rewrites together after a live run; structural acceptance is not a semantic hiring-policy evaluation.

The harness creates its own loopback-only Postgres container/database, temporary workspace and fixture group/operator. It cleans them up on success, failure or interruption and reports cleanup failures. It never uses application `DATABASE_URL`, deployed groups, or existing user records. Your Priorities site sign-in and group membership are fixtures; real application membership, external connectors, host restart/in-flight recovery and public hosting remain separate tests. Avoid a forced kill, which prevents normal cleanup; any manual cleanup should target only the reported test resources.

Cleanup stops new paid work and waits for active gateway calls to record their settled or unknown outcomes before deleting the disposable database. Idaho reports wait for the same drain before archiving receipts. If draining times out, the database/workspace are retained for reconciliation. Unknown receipts keep their reservations and are never retried automatically. Firecrawl responses are bounded at 16 MiB before parsing; normalized search excerpts remain capped at 60,000 characters each with explicit truncation metadata.


## Skills-First Analyzer browser test

From `server_api/`, run the package-view test. It builds the Lit UI with the API's installed dependencies and runs Chromium against a disposable PostgreSQL database.

```sh
npm run test:live-workflows:package-view -- .live-workflow-manual/results/idaho-50/resume-A34RY2/private-run-archive --screenshots /tmp/skills-first-analyzer-ui
```

The synthetic fixture checks two jobs sharing a title code, multiple findings and group access. The optional archived Idaho checkpoint exercises the run selector, full-page view, research drill-downs and mobile navigation. The test reads saved stage assets and runs offline.


For a visual comparison, build the UI from the original ZIP with `npm ci` and `npx vite build --base=/reference-assets/` in its `ui/` directory. Pass `--reference-build /absolute/path/to/ui/dist` to the browser test. It serves both bundles the same fixture data and fonts and compares their Analyst screenshots at 1440×940 and 390×844.
