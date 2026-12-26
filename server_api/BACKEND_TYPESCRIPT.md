# Backend TypeScript port

The API, workers and reusable maintenance commands now build from TypeScript. The [maintenance reference](MAINTENANCE.md) lists command paths, arguments and side effects. Read the [release checklist](#release-checklist) before changing a running installation.

## What moved

| Review order | Change | Where to look |
|---|---|---|
| 1. Contracts | Record model definitions, route order, middleware, permissions, queue names and concurrency before replacing implementations. | [Contract tests](test/backend.test.ts) and [fixtures](test/fixtures/backend/) |
| 2. Database | Register all 41 Sequelize models explicitly for the API, workers, seeds and test fixtures. Keep common model types separate from API projections. | [Registry](src/models/registry.ts), [columns](src/models/attributes.ts), [instances](src/models/instances.ts) and [methods](src/models/methods.ts) |
| 3. HTTP | Mount routers with their original middleware order. Put endpoint logic into supporting classes by feature and share operations between collection types. | [Authorization](src/authorization.cts), [group routes](src/controllers/groups/routes/), [group controllers](src/controllers/groups/), [shared actions](src/controllers/shared/) and [agent controllers](src/agents/controllers/) |
| 4. Workers | Register the 15 BullMQ handlers after the database and locale resources initialize. Keep wire names and concurrency explicit. | [Startup](src/services/workers/main.ts), [registry](src/services/workers/registry.ts), [payloads](src/services/workers/jobTypes.ts) and [processing code](src/services/engine/) |
| 5. Startup | Split the API into middleware, routing, session, single sign-on, invitation, client and error modules. Wait for synchronization and the existing startup migrations before listening. | [Server](src/server.ts), [migrations](src/migration.ts), [API](src/app.ts) and [application modules](src/application/) |
| 6. Operations | Convert 105 JavaScript and nine CommonJS scripts, plus five standalone engine entry points. Guard command execution with `import.meta.main`. | [Command runner](src/scripts/command.ts) and [entry points](test/fixtures/backend/maintenance.txt) |
| 7. Distribution | Compile TypeScript only, typecheck tests separately, verify emitted files and build the standalone workflow runtime before packing. | [Compiler settings](tsconfig.json), [test settings](tsconfig.test.json), [verification](scripts/verifyBuild.ts) and [repacking](scripts/repack.ts) |

The biggest routers now separate path registration from handling. For example, [groups](src/controllers/groups.ts) delegates route registration to feature modules, [GroupCreationController](src/controllers/groups/GroupCreationController.ts) handles creation, and [CollectionNews](src/controllers/shared/CollectionNews.ts) handles news for groups, posts, communities and domains. The long [group settings file](src/controllers/groups/settings.ts) primarily maps form fields.

The contract fixtures cover 595 columns, 217 associations, 414 route declarations across 24 routers and 56 additional agent route declarations. The agent fixtures include alternative registration modes. They do not imply that all those routes are mounted simultaneously. Authorization checks compare six actors across 36 actions and two access levels.

## Compatibility boundaries

- Use `.js` in relative imports from ordinary `.ts` modules. Five typed `.cts` entry points emit `.cjs` for [models](src/models/index.cts), [authorization](src/authorization.cts), [the queue](src/services/workers/queue.cts), [the logger](src/utils/logger.cts) and [the request adapter](src/utils/requestCompat.cts). Keep the shared database, logger and queue instances when loading through either Node or `tsx`.
- [32 historical scripts](test/fixtures/backend/historical-scripts.txt) remain unchanged. They include single-site reports, obsolete imports, destructive operations and one-off repairs. They are excluded from builds and can refer to retired modules. Review them separately before any reuse.
- Existing migration history, database CLI configuration, archived exporters and tracked generated output remain as they were. Client declarations come from `../webApps/client/src`. The TypeScript port changes two workflow integration points, the optional community ID in [access](src/liveWorkflows/access.ts) and the shared model registry and router import in the [group creation fixture](src/liveWorkflows/tests/manual/groupCreationFixture.ts).

## Reproduce the checks

Use Node 24 and npm. The port was tested with Node 24.14.0. Install from the lockfiles in a dedicated checkout. Run these commands from `server_api`.

```sh
npm ci
(cd ../webApps/client && npm ci)
npx --no-install tsc --noEmit
npm run typecheck:backend
(cd ../webApps/client && npx --no-install tsc --noEmit)
npm test
npm run test:live-workflows:ported
npm run typecheck:live-workflows
npm run test:backend:isolated
```

- `npm test` runs the backend, All Our Ideas and main live workflow suites. The extra ported suite checks workflow runtime and protocol behavior.
- [The isolated runner](test/isolated.ts) requires a non-root Unix user, a PostgreSQL server installation with `pg_config` on the path and `redis-server`. It creates a private temporary cluster on a Unix socket and a password-protected Redis instance on loopback. It supplies a clean test environment and removes the temporary services and data when it finishes. Tests exercise real HTTP, SQL, Redis and BullMQ traffic with local fixtures for external services.
- For existing disposable services, `npm run test:backend:integration` expects `YP_TEST_DATABASE_NAME`, `YP_TEST_DATABASE_HOST`, `YP_TEST_DATABASE_PORT`, `YP_TEST_DATABASE_USERNAME`, `YP_TEST_DATABASE_PASSWORD` and `YP_TEST_REDIS_URL`. Use a fresh empty PostgreSQL database ending in `_test` and a private test Redis. The tests create tables and write records. This mode leaves its data in place. Use a clean environment without live service credentials.
- Real identity providers, SMTP, SMS, cloud media, AI, external analytics, payment services and browser or live workflow runs need separate staging checks if enabled.

### Build and package

Use a fresh build directory for each release. TypeScript leaves obsolete files in an existing output directory. The repository tracks older `dist` files, so prepare a clean output directory in an isolated build copy and keep generated changes out of the source review.

```sh
npm run build
npm run pack:backend
```

`build` targets `dist`. `pack:backend` runs the `prepack` hook, which builds `ts-out`, builds the independent workflow runtime and checks for missing or unexpected JavaScript. It creates the ordinary npm archive and a `*-compiled.tgz` with the compiled API at the package root. This command does not publish.

| Layout | API | Workers | Example report |
|---|---|---|---|
| Development build | `node ts-out/server.js` | `node ts-out/services/workers/main.js` | `node ts-out/scripts/showStatuses.js` |
| Production build | `node dist/server.js` | `node dist/services/workers/main.js` | `node dist/scripts/showStatuses.js` |
| Installed compiled package, from its root | `node server.js` | `node services/workers/main.js` | `node scripts/showStatuses.js` |

## Release checklist

1. **Reconcile concurrent work.** Integrate the live workflow changes in a separate review checkout. Pay particular attention to `src/app.ts`. If the workflow branch adds `./liveWorkflows/workflowDispatcher.js`, preserve its side-effect import before modules that load Undici through the preview controllers. Keep the workflow HTTP mount and WebSocket forwarding in place. Recheck the group creation fixture and rerun the suites above against the combined changes.
2. **Check configuration and schema.** Take a database backup and record current API and worker versions, queue prefix, scheduled commands and in-flight jobs. Production uses `DATABASE_URL`. Other environments use `YP_DEV_DATABASE_*`. Startup runs the existing checks for `domains.user_id`, `domains.only_admins_can_create_communities` and `groups.private_access_configuration` and its GIN index on the application database. It expects the base tables in production. Leave `FORCE_DB_SYNC` and `FORCE_DB_INDEX_SYNC` unset unless specifically doing schema work. Even a non-empty string such as `false` enables those flags.
3. **Review job compatibility.** Pause scheduled producers and drain existing reports, campaigns and moderation jobs on the old workers. New progress checks require ownership, collection and job metadata that older rows can lack. Pair the API and workers from the same build. Update scheduled paths to the emitted `.js` filenames and check arguments against the [command reference](MAINTENANCE.md). The analytics importer needs `AC_ANALYTICS_BASE_URL`, `AC_ANALYTICS_CLUSTER_ID` and `AC_ANALYTICS_KEY` from the environment. Rotate any previously embedded credential that was valid.
4. **Stage with controlled destinations.** Use a test database, a separate queue prefix, test accounts and a mail sink. Check private and public collection access, sign-in, invitation replay, edits and votes, translations, media, clone operations, reports and campaign status. Verify report links expire and the requesting user can retrieve them. Inspect worker failures and queue depth. Test the workflow mount under the intended feature flag.
5. **Switch processes together.** Use one approved artifact for both processes. Verify startup, sessions and worker registration before resuming producers. Watch database errors, HTTP failures, duplicate mail, report completion and backlog. Restore schedules only after verifying paths and arguments for each command.

### Behavior to review in staging

- Collection news uses the authorized destination. Comments and news stories commit with their first revision before moderation or activity jobs are queued. Campaign recipient and campaign counters update together. Report and campaign status endpoints reject mismatched jobs.
- Immediate notification emails require the email preference and immediate frequency. The delayed digest command only reports the backlog. The legacy HTTP bulk update payload sent to `process-notification-delivery` still performs verification only. The separate `process-bulk-status-update` worker can apply changes and enqueue notifications. Check the intended sending path before enabling a bulk operation.
- Similarity updates remain disabled. The standard schema lacks the historical `ac_list_users.sms` column and the legacy SMS campaign transport and creation extension are absent. A failed list import rolls back. These checks do not establish support for sending SMS. The alternate subscription router remains unmounted.
- The old Kue diagnostics now inspect BullMQ and do not retry jobs. Some maintenance commands grant access, overwrite files, export personal information or delete records. Commands with more than one transaction can partially complete. Pseudonymous activity exports can still contain identifying free text.

### Rollback

Pause incoming writes and scheduled jobs. Record completed operations and isolate queued jobs produced by the new build. Restore the previous API, workers, configuration and command paths as one version. Check that the old version can use the current schema before reopening traffic. Preserve additive schema changes unless a reviewed recovery requires restoring a backup. Reconcile already committed data, report links and messages before replaying any jobs. Reverting code cannot undo a sent message or completed maintenance command.
