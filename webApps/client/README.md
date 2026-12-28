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

## Rolling out pending submissions

Deploy the updated `/api/pending` routes and controllers before or alongside this client. Forward `X-YP-Pending-Owner` and `X-YP-Pending-Group` unchanged. The server checks the signed-in account for every draft. Arguments, votes and vote removals also carry the reviewed group. The controller locks the idea row, checks its group and saves the contribution in the same transaction. Earlier versions that check only the owner cannot enforce this group check.

The client never falls back to an ordinary write. If the guarded route is unavailable, the draft stays in browser storage and may show an unconfirmed delivery warning.

Delay the group settings request while sending a draft. Sign in to a different account in another tab and release the request. The server should return HTTP 412 with `PENDING_OWNER_MISMATCH`, leave both accounts unchanged and let the original account review the draft again. A previous uncertain-delivery warning should remain.

## Behavior to verify during integration

- **Community folders.** Copy a folder link from the domain page. Open it in a fresh tab and reload it. Both requests should serve the app at `/community/:id` with the folder's children. Open a child near the end of a long folder and use Back to check that it stays in view.
- **Participation.** On narrow screens, the group header keeps the counts visible by default. Its compact toggle hides them and remembers the preference in `yp-compact-ideas`. Check long labels, right-to-left layouts, large text and keyboard navigation on real devices.
- **Submissions.** Signed-in users can review pending votes, new ideas and arguments before sending or discarding them. Reconnecting never sends these writes automatically. If a response is lost, check for an existing submission before repeating it. In browsers with Web Locks, hold a send in one tab and try to discard the item in another. The second tab should preserve the item until the send finishes. Browsers without Web Locks only guard against simultaneous actions within a tab. The server still needs to enforce permissions, quotas and duplicate protection.
- **Pending review.** Queue two ideas with the same title in different groups. Also queue supporting and opposing recordings for one idea. Check the destination IDs, argument side and recording IDs before sending or discarding. The group name comes from the saved draft and may predate a rename. Try two ideas with the same fixed title. Check that visible answers and any initial argument distinguish them after reload. Older drafts need the group’s question definitions to safely preview answers.
- **Sending saved drafts.** While writing a new idea, send an earlier idea or argument from the review panel. Check that the editor keeps the unfinished text and the group refreshes once when you leave the editor. Send an argument from the group and reopen its idea. The debate and count should include the confirmed argument while keeping any other draft.
- **Moved ideas.** Save an argument and a vote offline, then move the idea to another group before reconnecting. For each draft, the first click on Send should show the new group and keep the draft pending. Review each again and check that the argument goes to the new group and the vote uses its current limit. Move the idea again after the client checks its group but before the server saves. Expect HTTP 409 with `PENDING_GROUP_CHANGED`. The draft and any previous delivery warning should survive. The client should request the new destination and wait for another review.
- **Participation changes.** Close submissions, disable debate or hide downvotes after saving a matching draft. Sending it should leave the draft available for review without posting it. Check that a failed settings lookup also preserves the draft. Re-enable the action and check that a new review can send it. For both a queued vote and a removal, confirm that an omitted or non-boolean `canVote` keeps the original draft pending until the group explicitly returns `true`.
- **Legacy idea forms.** Create and edit an idea in a group with comma-separated `structuredQuestions`. Check that the description matches the saved answers after reopening it. Also clear the only answer in a one-question form. The client sends `structuredAnswers=` in that case, and the current server skips empty strings, so the previous answer may reappear.
- **Ideas with password questions.** Use a dummy password in a question or a follow-up field. Save offline and check that the idea stays open and the pending list is unchanged. Check `localStorage`, `sessionStorage`, `yp-form-error` and both answer change events for leaks. Reconnect and save once to submit the live draft.
- **All Our Ideas voting.** Vote and switch to Results before the response arrives. Return to Voting during the delay and again after confirmation. Check that the old pair stays disabled while pending, the next pair appears once, and only a confirmed vote increments the count. Repeat with Skip and with a failed request.
- **Survey drafts.** Use sample data to check that password questions and questions with password detail fields leave no answer in draft storage. Select a checkbox with a comma in its label while translations load. The selection should survive translation and reload. With options `A,B`, `A` and `B`, select the last two. Both should reopen separately. New drafts store individual choices and join them only when submitting. Older comma-separated answers can be ambiguous, so the client prefers the longest matching label.
- **Browser storage.** Pending items and regular account survey drafts are scoped to the user in local storage. Anonymous survey drafts use session storage even when the server has assigned the guest a user ID. Reload the tab to check that the guest gets the same draft. This is plaintext browser storage accessible to the device user. Old records without an owner are left untouched and never replayed. Storage may be unavailable or cleared.
- **Offline behavior.** The service worker caches allowlisted, versioned public assets. API traffic and requests carrying Authorization or Range headers bypass the worker cache. Network failures during page navigation show a static offline page. A new worker lets the user decide when to reload.
- **External login.** Start an action that requires Facebook or SAML login. Interrupt the session check after returning from the provider. The login dialog should stay open. Retry and verify that the action resumes once. Start a rating with an account that needs to confirm its email and answer registration questions. Delay the email module and check that both prompts and the rating remain available.
- **Repeated registration questions.** Use two questions with the same label. Give them different answers, interrupt registration and retry. Check both fields and both submitted answers. Reopen a saved response with both answers and check their order.
- **Voting after login.** Start a vote while signed out. Let the admin rights response reload the list before the session check returns. Check for exactly one vote on the original idea whether the replacement card loads before or after verification. Repeat after closing the login dialog, leaving the page or signing in with an existing vote. None of these cases should send a vote. Also block the login module download. Dismiss the error and sign in separately to check that no vote is sent. Retry the download in a new attempt and check that the requested vote is sent once.
- **Group vote limits.** In a group with two votes available, delay the first response. Both vote buttons on every idea in that group should stay disabled until the request succeeds or fails. Check that another group remains usable and the remaining allowance reflects only confirmed votes. In two tabs with Web Locks, send a pending idea and a pending vote with one vote left. Try both orders. The first confirmation consumes the last vote, including the author’s automatic vote on a new idea. The other draft should stay pending.
- **Creating ideas with one vote left.** Start sending a saved idea, close the review and try to save the open editor. Check both Save buttons and Enter while the first request is pending. After confirmation the editor should keep its draft and explain the limit when you try again. Repeat in the opposite order and across two tabs with Web Locks. Return to the group before the online save completes. The author’s confirmed vote should still count.
- **Vote totals.** Queue a vote, sort the group and scroll the idea out of view. Send the vote and scroll back. Check that the row and detail view each reflect the change exactly once. Repeat with a vote removal.
- **Returning to a group.** Leave during the first page load. Resize across the 900px breakpoint and go back. The list should retry that page once without needing a click on More.
- **Activity feeds.** Leave a feed while its first or next page loads. Return after the response and check that the page appears once. After a failed load, Retry should request the same cursor.
- **Argument confirmation.** Submit an argument and return to the group before the server replies. Reopen the idea after confirmation. The argument should appear once with an updated count. Check that only the submitted draft cleared and any newer text or recording remains.
- **Argument recordings.** Type an argument while its recording uploads or transcodes. Check that progress and Cancel remain accessible and the Add point button stays disabled on that side. Try the opposite side independently. Cancel and submit the text, then repeat with a completed recording. Check that the next argument starts without that recording.
- **Rating totals.** Rate an idea in the list and open it before the totals refresh. Rate it again and use Back before the second refresh finishes. Deliver the responses in reverse order. Check that both views show the latest totals and any draft argument survives. Also open the next idea while the first idea’s rating is loading. Return to the first one and check its totals in both the detail view and the list. Sort the list during another delayed detail refresh. Confirm that the new order, edited titles and debate counts survive when ratings arrive. While signed in, save a rating in grid view, resize to list view and close the dialog. Confirm that the replacement row shows the new total and keeps any argument count updated during the refresh.
- **Campaign activation.** Activate one channel while creating or deleting a different campaign. Refresh the list before the activation finishes, then repeat with the responses reversed. Check that the first campaign stays disabled until its save finishes and activating a second channel keeps the first active.
- **Location.** Search for two different locations with the configured Google Maps provider. Only the last pin should remain. Remove the location, add it again and verify that the saved coordinates match.
- **Post uploads.** Start a header image and document upload together. Check both Save buttons and Enter while each transfer is pending. After both finish, save the idea and reopen it to check the image and document.
- **Media.** Recording uses native MP4 support to match the upload API. Browsers lacking that capability offer file selection. Test real permissions, microphones, cameras, playback and signed uploads on supported phones, including Safari. Replace a completed recording and check that Save stays disabled during upload and transcoding. Cancel the replacement and confirm that saving the idea leaves the superseded recording out.
- **Workflow agents.** Choose a target and a restart agent for reuse. Disable each agent in turn and check that its selection clears, any outdated estimate closes and valid selections remain. Reuse should require a new restart choice. With all agents disabled, neither a trial nor an estimate should be available.
- **Integration.** Verify session changes, voting limits, survey acknowledgements, search and pagination, custom ratings, translations, workflow approval and reconnect behavior against the intended API before release. Fixture runs do not validate a live tenant, third-party integrations or actual workflow charges.
