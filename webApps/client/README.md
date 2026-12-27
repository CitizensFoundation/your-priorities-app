# Your Priorities client

This directory contains the Lit application and the source of the `@yrpri/webapp` SDK. Run the commands below from `webApps/client` with Node.js 24 and npm. Use a full checkout of the repository. The type checker and SDK packager read the shared Skills First declaration from `server_api/workflow-packages/skills-first/source/memoryTypes.d.ts`.

## Check the client in isolation

```sh
npm ci --ignore-scripts
npx tsc --version
npm run verify
```

The browser suites need a local Chrome installation. Set `CHROME_PATH` to its executable if Chrome is outside the standard location. The tests start local fixture servers, use simulated accounts and media devices, and need no running API, credentials or database. The production tests run from a fresh Rollup build under the ignored `test-results/production/` directory. They skip the legacy asset copy and leave deployment output alone.

| Command | What it checks |
| --- | --- |
| `npm run typecheck` | The app, both browser test projects and the vendored deepmerge package |
| `npm run lint` | Lit templates and ESLint runtime checks. Lit warnings are reported separately from errors. |
| `npm test` | Node regression tests and all Web Test Runner suites in Lit development and production modes |
| `npm run test:browser -- test/browser/posts-list.test.ts` | A single component suite |
| `npm run checksize` | A fresh fixture build and a 350,000-byte gzip budget for the HTML entry and its static JavaScript imports |
| `npm run test:production` | The size check plus Chrome interactions, accessibility checks, offline behavior and screenshots against the built files |
| `npm run test:sdk` | An offline pack and repack in a temporary directory, then type checking and bundling a sample consumer |
| `npm run verify` | Type checking, lint, Node and component tests, production Chrome checks and the SDK test |

After a successful production run, open `test-results/production/index.html` locally. The gallery embeds its screenshots and compares the default and compact layouts. `size.json` lists the initial files and the module graph. The budget excludes lazy chunks, fonts, images, translations and API responses. Measure page load time separately.

To check Firefox against the same bundle, run the following after Chrome finishes.

```sh
YP_TEST_BROWSER=firefox npm run test:bundle
```

The default executable is `/usr/bin/firefox`. Set `FIREFOX_PATH` to override it. `npm run test:firefox` includes a new build if one is needed. The Firefox gallery is at `test-results/production/firefox/index.html`. Run the build commands serially because they share the same fixture output.

## Development and packaging

- The lockfile selects TypeScript 7.1.2 for `tsc` via `@typescript/native`. The `typescript` npm alias supplies the TypeScript 6 JavaScript API for tools that use it, including Web Test Runner's source transpiler. Check `npx tsc --version` after dependency changes.
- `npm start` runs the development server on port 4444 and proxies `/api/` to localhost port 4242. Use this only when you intend to connect a backend.
- `npm run build` replaces `dist/`, generates the custom elements manifest and replaces the deployment copy under `server_api/webAppsDist/client/`. Use `npm run build:fixture` for an isolated build.
- To inspect a local release archive, run `npm pack` in a clean checkout and then `node repack.js`. The first step runs the prepack build and release checks. The second prints the path of the flattened archive used by SDK consumers. Neither command publishes.
- The build uses the pinned `@policysynth/agents` package. `scripts/prepare-sdk.ts` copies its licensed model enums and ambient types into `policySynth/contracts/` and uses serialized registry attributes for the browser. Consumers can import `PsAiModelSize` from `@yrpri/webapp/policySynth/contracts/aiModelTypes.js`. Projects that run Policy Synth agents must declare that server package themselves.
- SDK applications can import components such as `@yrpri/webapp/yp-post/yp-post-actions.js`. Include `node_modules/@yrpri/webapp/globals.d.ts` in the consumer's TypeScript project to load the ambient types. The consumer smoke test uses bundler resolution and `skipLibCheck`.

## Behavior to verify during integration

- **Participation.** On narrow screens, the group header keeps the counts visible by default. Its compact toggle hides them and remembers the preference in `yp-compact-ideas`. Check long labels, right-to-left layouts, large text and keyboard navigation on real devices.
- **Submissions.** Signed-in users can review pending votes, new ideas and arguments before sending or discarding them. Reconnecting never sends these writes automatically. If a response is lost, check for an existing submission before repeating it. Web Locks coordinate pending submissions across supporting tabs. The server still needs to enforce permissions, quotas and duplicate protection.
- **Moved ideas.** Save an argument and a vote offline, then move the idea to another group before reconnecting. For each draft, the first click on Send should show the new group and keep the draft pending. Review each again and check that the argument goes to the new group and the vote uses its current limit. Also test a move between the client's membership check and the write. Only the server can enforce membership at the moment it saves the submission.
- **Legacy idea forms.** Create and edit an idea in a group with comma-separated `structuredQuestions`. Check that the description matches the saved answers after reopening it. Also clear the only answer in a one-question form. The client sends `structuredAnswers=` in that case, and the current server skips empty strings, so the previous answer may reappear.
- **Browser storage.** Pending items and signed-in survey drafts are scoped to the user in local storage. Anonymous survey drafts use session storage. This is plaintext browser storage accessible to the device user. Old records without an owner are left untouched and never replayed. Storage may be unavailable or cleared.
- **Offline behavior.** The service worker caches allowlisted, versioned public assets. API traffic and requests carrying Authorization or Range headers bypass the worker cache. Network failures during page navigation show a static offline page. A new worker lets the user decide when to reload.
- **Media.** Recording uses native MP4 support to match the upload API. Browsers lacking that capability offer file selection. Test real permissions, microphones, cameras, playback and signed uploads on supported phones, including Safari.
- **Integration.** Verify session changes, voting limits, survey acknowledgements, search and pagination, custom ratings, translations, workflow approval and reconnect behavior against the intended API before release. Fixture runs do not validate a live tenant, third-party integrations or actual workflow charges.
