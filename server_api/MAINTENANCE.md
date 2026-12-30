# Maintenance commands

Run commands from `server_api` with Node 24. The paths in the tables are relative to `src/`. Each links to its implementation. To use a build, replace `src/` with `ts-out/` and `.ts` with `.js`. In the repacked npm archive the same modules are at the package root.

For example, these two commands read the same list of statuses using the source or the build.

```sh
node --import tsx src/scripts/showStatuses.ts
node ts-out/scripts/showStatuses.js
```

- Brackets mark optional arguments. Entity arguments such as `group`, `author` and `actor` are numeric IDs. Pass text with spaces as one shell argument. Preserve the spelling and case of command names.
- `input` accepts a local CSV file or an HTTP(S) URL. Prefer a reviewed local copy for writes. Include a header unless the row says otherwise. `base` supplies an optional prefix for returned links. Use a private destination for exports. Some commands include email, identifiers, IP addresses or free text. File exports can overwrite existing files.
- Check the configured database and queue prefix before running commands. The production connection uses `DATABASE_URL`. Other environments use `YP_DEV_DATABASE_*`. Development mode or `FORCE_DB_SYNC` may run schema synchronization on connection, including for a report.
- Writes take effect immediately. A command that commits in batches can leave earlier batches applied after a failure. Review its source before retrying. In particular, granting access to all collections includes private ones. No bulk operation in this reference is a dry run unless explicitly described as a preview.

The [entry point inventory](test/fixtures/backend/maintenance.txt) covers the 114 converted commands under the two scripts directories and five standalone engine commands. The [historical files](test/fixtures/backend/historical-scripts.txt) remain in source for reference. The build excludes those JavaScript files and does not provide their former dependencies.

## Counts, diagnostics and reports

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/analyseRatingsForCommunity.ts](src/scripts/analyseRatingsForCommunity.ts) | `community [group]` | Rating analysis CSV. |
| [scripts/analyzeEndorsementsByCountry.ts](src/scripts/analyzeEndorsementsByCountry.ts) | `post geoIpDatabase` | Country counts using a local MaxMind database. |
| [scripts/bulkStatusUpdates/listUpdates.ts](src/scripts/bulkStatusUpdates/listUpdates.ts) | None | List bulk update IDs and names. |
| [scripts/countCommunity.ts](src/scripts/countCommunity.ts) | `community` | Report community counts. |
| [scripts/countCommunityUsers.ts](src/scripts/countCommunityUsers.ts) | `community [--include-identifiers]` | Count actions and distinct participants. The flag includes user IDs. |
| [scripts/countDelayedNotifications.ts](src/scripts/countDelayedNotifications.ts) | None | Count delayed notifications. |
| [scripts/countGroup.ts](src/scripts/countGroup.ts) | `group` | Report group counts. |
| [scripts/countUniqueVotersInAGroup.ts](src/scripts/countUniqueVotersInAGroup.ts) | `group` | Summarize distinct voters. |
| [scripts/displayAuthorForPost.ts](src/scripts/displayAuthorForPost.ts) | `post` | Look up the author. |
| [scripts/endorsementFraudDetection/analyseEndorsementsForCommunity.ts](src/scripts/endorsementFraudDetection/analyseEndorsementsForCommunity.ts) | `community [group]` | Endorsement analysis CSV for review before any removal. |
| [scripts/findUnusedClientImports.ts](src/scripts/findUnusedClientImports.ts) | `htmlDirectory` | Scan HTML for unused client imports. |
| [scripts/showCategoryForGroup.ts](src/scripts/showCategoryForGroup.ts) | `group` | List category information. |
| [scripts/showOldActivityTypes.ts](src/scripts/showOldActivityTypes.ts) | None | Report historical activity types. |
| [scripts/showPostsMissingCategoryForGroup.ts](src/scripts/showPostsMissingCategoryForGroup.ts) | `group` | Find posts with no category. |
| [scripts/showStatuses.ts](src/scripts/showStatuses.ts) | None | List posts with a nonzero official status. |
| [scripts/showUniqueVotersInCommunity.ts](src/scripts/showUniqueVotersInCommunity.ts) | `community [--include-identifiers]` | Deduplicate voters. The flag exposes names and national IDs. |
| [scripts/testForEndorsments.ts](src/scripts/testForEndorsments.ts) | `email [post]` | Look up endorsements by account. |
| [services/engine/notifications/process\_delayed\_notifications.ts](src/services/engine/notifications/process_delayed_notifications.ts) | None | Inspect pending digests by frequency. Sends no mail. |
| [services/scripts/kue\_status.ts](src/services/scripts/kue_status.ts) | None | BullMQ counts by queue, despite the historical Kue name. |
| [services/scripts/kue\_watch\_stuck\_jobs.ts](src/services/scripts/kue_watch_stuck_jobs.ts) | None | One snapshot of active IDs, durations and worker counts. Leaves jobs untouched. |
| [services/scripts/translations\_list.ts](src/services/scripts/translations_list.ts) | `searchText` | Find cached translations containing literal text. |

## Exports

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/exportAllStatusChanges.ts](src/scripts/exportAllStatusChanges.ts) | `domain` | Print status changes from public groups in this domain. |
| [scripts/exportEndorsementsForCommunity.ts](src/scripts/exportEndorsementsForCommunity.ts) | `community file` | Save endorsement CSV. |
| [scripts/exportPointQualitiesForCommunity.ts](src/scripts/exportPointQualitiesForCommunity.ts) | `community file` | Save point quality CSV. |
| [scripts/exportPostsDataSetForDomain.ts](src/scripts/exportPostsDataSetForDomain.ts) | `domain directory` | Write the dataset for public collections and published content. |
| [scripts/exportPostsForGroup.ts](src/scripts/exportPostsForGroup.ts) | `group base file` | Save post details and arguments. Pass an empty base argument for the default links. |
| [scripts/exportRatingsForPost.ts](src/scripts/exportRatingsForPost.ts) | `post` | Print CSV with the rating dimension and value. |
| [scripts/exportUserEndorsementsWithUserAnalysis.ts](src/scripts/exportUserEndorsementsWithUserAnalysis.ts) | `group file` | Save votes with registration answers and voter metadata. |
| [scripts/exportUsersForCommunity.ts](src/scripts/exportUsersForCommunity.ts) | `community` | Print member email and name CSV. |
| [scripts/exportUsersForDomain.ts](src/scripts/exportUsersForDomain.ts) | `domain` | Print member email and name CSV. |
| [scripts/exportUsersForGroup.ts](src/scripts/exportUsersForGroup.ts) | `group` | Print member email and name CSV. |
| [scripts/exports/ratingDistribution.ts](src/scripts/exports/ratingDistribution.ts) | `community` | Print rating distribution CSV. |
| [scripts/exports/whoEndorsedWhatByCommunity.ts](src/scripts/exports/whoEndorsedWhatByCommunity.ts) | `community` | Print voter and post details as CSV. |
| [scripts/gallery/exportGalleryData.ts](src/scripts/gallery/exportGalleryData.ts) | `group file` | Write gallery CSV. |
| [scripts/landUseGame/export3Ddata.ts](src/scripts/landUseGame/export3Ddata.ts) | `group [file]` | Export the local tile and comment data. Defaults to a file in the OS temporary directory. |
| [scripts/mapping/community\_map\_csv.ts](src/scripts/mapping/community_map_csv.ts) | `community` | Print the linked community map as CSV. |
| [scripts/simpleExportForGroupsForCommunity.ts](src/scripts/simpleExportForGroupsForCommunity.ts) | `community file` | Save a group summary. |
| [scripts/simpleExportForPointsForCommunity.ts](src/scripts/simpleExportForPointsForCommunity.ts) | `community file` | Save a point summary. |
| [scripts/simpleExportForPostsForCommunity.ts](src/scripts/simpleExportForPostsForCommunity.ts) | `community file` | Save a post summary. |
| [services/engine/analytics/export\_anon\_community\_activities.ts](src/services/engine/analytics/export_anon_community_activities.ts) | `community newDirectory` | Create four related activity CSVs with per-export pseudonyms. Text may identify contributors. Translation can call the configured provider. |

## Access and account changes

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/addRatingUsersToGroup.ts](src/scripts/addRatingUsersToGroup.ts) | `group` | Add participants who rated content in this group. The import commits all memberships and counters together. Concurrent first votes can wait for the same group, community or domain. |
| [scripts/addUserToOrganization.ts](src/scripts/addUserToOrganization.ts) | `user organization` | Add the user to the organization. |
| [scripts/cloning/setAdminsFromURL.ts](src/scripts/cloning/setAdminsFromURL.ts) | `actor input [base]` | Grant community and group administration from community ID and admin email rows. |
| [scripts/createInvitesAndShow.ts](src/scripts/createInvitesAndShow.ts) | `community sender count [campaignName]` | Create invitation links valid for 30 days. Protect stdout as a credential. Sends no mail. |
| [scripts/keys/addOidcToDomain.ts](src/scripts/keys/addOidcToDomain.ts) | `domain clientId secret issuer authorizationURL tokenURL userInfoURL [endSessionURL]` | Store OIDC configuration. Pass a dash for the secret to read YP_OIDC_CLIENT_SECRET. |
| [scripts/setAdminOnAll.ts](src/scripts/setAdminOnAll.ts) | `email` | Grant administration across all active domains, organizations, communities and groups. |
| [scripts/setDomainAdmin.ts](src/scripts/setDomainAdmin.ts) | `email domain` | Grant administration in one domain. |
| [scripts/setMemberOfAll.ts](src/scripts/setMemberOfAll.ts) | `email` | Grant membership across all active collections. |
| [scripts/setUserOnAll.ts](src/scripts/setUserOnAll.ts) | `email` | Same global membership operation as setMemberOfAll. |
| [scripts/unlinkSsn.ts](src/scripts/unlinkSsn.ts) | `identityNumber` | Unlink the identity number from exactly one matching account. |

## Publishing and settings

The community-wide author and official status commands lock published posts in ID order. The author command then locks their published replies. Both commands recheck the selection under the group, folder and community locks before writing. A changed selection restarts the transaction. After three unsuccessful attempts the command exits without committing changes.

The bulk worker and all three manual `performUpdate` commands look up the selected title in `config.templates` first. If that title is absent, they check the update's separate `templates` field. Both fields accept a list or a map keyed by title. The selected entry supplies the text and the manual announcement's silent mode. A missing named template stops the operation. Posts without a selected template use their custom message.

The three manual `performUpdate` commands commit stories, collection counters and activities together before submitting jobs to Redis. Each new story adds one point to its group and ancestors. Retrying a committed announcement leaves the counters unchanged. If submission fails, the command reports an error. The bulk worker retries pending jobs automatically. Rerunning the command also resumes pending activities for that update, including stories whose status already changed. When recovery runs after a moderator blocks or deletes a story, the activity worker skips subscriber notifications. The delivery and email workers also check publication before sending queued point messages. These commands leave the bulk email plan's `sent_at` unchanged.

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/bulkStatusUpdates/mergeLatestPostsToUpdate.ts](src/scripts/bulkStatusUpdates/mergeLatestPostsToUpdate.ts) | `update` | Refresh the post selection in a draft. Applied updates with pending dispatches or a send timestamp are frozen. |
| [scripts/bulkStatusUpdates/performUpdate.ts](src/scripts/bulkStatusUpdates/performUpdate.ts) | `update author` | Apply configured statuses and publish stories. The CLI does not invoke the bulk mail worker. |
| [scripts/bulkStatusUpdates/performUpdateForGroup.ts](src/scripts/bulkStatusUpdates/performUpdateForGroup.ts) | `update author group` | Apply the update to a single configured group. |
| [scripts/bulkStatusUpdates/performUpdateForStatus.ts](src/scripts/bulkStatusUpdates/performUpdateForStatus.ts) | `update author statuses [extraPostIds]` | Filter by current status. Supply comma-separated integers for each list. |
| [scripts/change/setUseNewVersion.ts](src/scripts/change/setUseNewVersion.ts) | `domain true/false` | Change the client version flag. |
| [scripts/changeLanguage.ts](src/scripts/changeLanguage.ts) | `post/point id language` | Change a post or point language. |
| [scripts/changeOfficalStatus.ts](src/scripts/changeOfficalStatus.ts) | `post status` | Set one official status. |
| [scripts/cloning/setExternalIdsFromURL.ts](src/scripts/cloning/setExternalIdsFromURL.ts) | `actor input [base]` | Set community external IDs from community ID and external ID rows. |
| [scripts/gallery/refreshAcApiPostIdsForCommunity.ts](src/scripts/gallery/refreshAcApiPostIdsForCommunity.ts) | `community` | Queue low-priority post refreshes. |
| [scripts/importAllLocalesFromLocalFolders.ts](src/scripts/importAllLocalesFromLocalFolders.ts) | `importDirectory repositoryDirectory` | Validate and write local locale files. Input contains a clientApp directory. |
| [scripts/loadTestCreateDummyContentForGroup.ts](src/scripts/loadTestCreateDummyContentForGroup.ts) | `group [count]` | Create published dummy posts for load testing. The default is 5001. |
| [scripts/setEarlQuestionIdOnGroup.ts](src/scripts/setEarlQuestionIdOnGroup.ts) | `question group` | Update the existing All Our Ideas question ID. |
| [scripts/setLanguageOnGroupCommunitesFromUrl.ts](src/scripts/setLanguageOnGroupCommunitesFromUrl.ts) | `input language [base]` | Set group languages from a list of community IDs. The ID header is optional. |
| [scripts/setNewUserForContentOfCommunity.ts](src/scripts/setNewUserForContentOfCommunity.ts) | `community author` | Change authorship of active posts, their points and both sets of revisions. |
| [scripts/setOfficialStatusOnAllPostsForCommunity.ts](src/scripts/setOfficialStatusOnAllPostsForCommunity.ts) | `community status` | Change official status for posts in the community. |
| [scripts/updateFromAlthingi.ts](src/scripts/updateFromAlthingi.ts) | `session domain user mapping [activityEnabled]` | Import Alþingi issues. Map categories to groups using category=group pairs separated by a colon. |
| [services/scripts/analytics/setup\_all\_plausible\_goals.ts](src/services/scripts/analytics/setup_all_plausible_goals.ts) | None | Configure remote goals using PLAUSIBLE_API_KEY, PLAUSIBLE_SITE_NAME and PLAUSIBLE_BASE_URL. |

## Copies, moves and restores

Group and community moves lock the affected points before the collection and recheck ownership under lock. If the selection changes, the move rolls back and retries. After three unsuccessful attempts the command exits without committing the move.

When a reply or activity lacks a group ID, both commands recover it from the current non-deleted parent post, including a blocked post. A stale community ID cannot bring another group's discussion along. Only standalone content without a group or in the shared news group follows its community ID directly.

Direct notification items follow the affected activities in the same transaction. Recovering a group ID reopens saved group and community feed intervals that cover the affected activity. Recommendations stay scoped to their original feeds.

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/cloning/cloneFromUrlScript.ts](src/scripts/cloning/cloneFromUrlScript.ts) | `community domain input` | Create demo communities from one name per row without a header. |
| [scripts/cloning/cloneWBFromUrlScriptAndCreateLinks.ts](src/scripts/cloning/cloneWBFromUrlScriptAndCreateLinks.ts) | `domain admin input [base]` | Copy communities, groups, posts and points, and link them. Use the Russian layout below. |
| [scripts/cloning/cloneWBFromUrlScriptNoUsersOrPoints.ts](src/scripts/cloning/cloneWBFromUrlScriptNoUsersOrPoints.ts) | `domain admin input [base]` | Use the Russian layout to copy through posts, skipping participants and points. |
| [scripts/cloning/cloneWBSerbianFromUrlScriptAndCreateLinks.ts](src/scripts/cloning/cloneWBSerbianFromUrlScriptAndCreateLinks.ts) | `domain admin input [base]` | Copy communities with links using the Serbian layout. |
| [scripts/cloning/copyCommunityConfigAndTranslationsFromURL.ts](src/scripts/cloning/copyCommunityConfigAndTranslationsFromURL.ts) | `actor onlyThemeColors input [base]` | Copy theme colors from source to destination community IDs. |
| [scripts/cloning/copyCommunityOneGroupToDomainNoUsersNoEndorsements.ts](src/scripts/cloning/copyCommunityOneGroupToDomainNoUsersNoEndorsements.ts) | `community group domain` | Copy just the selected group into a new community without users or endorsements. |
| [scripts/cloning/copyCommunityToDomainNoUsersNoEndorsements.ts](src/scripts/cloning/copyCommunityToDomainNoUsersNoEndorsements.ts) | `community domain` | Copy a community without users or endorsements. |
| [scripts/cloning/copyCommunityToDomainWithEverything.ts](src/scripts/cloning/copyCommunityToDomainWithEverything.ts) | `community domain` | Copy a community with content, voting and users. |
| [scripts/cloning/copyCommunityToDomainWithOnlyGroups.ts](src/scripts/cloning/copyCommunityToDomainWithOnlyGroups.ts) | `community domain` | Copy the community and group structure. |
| [scripts/cloning/copyGroupConfigAndTranslationsFromURL.ts](src/scripts/cloning/copyGroupConfigAndTranslationsFromURL.ts) | `actor mode input [base]` | Copy settings from source to destination group IDs. See modes below. |
| [scripts/cloning/copyPostVideosFromURL.ts](src/scripts/cloning/copyPostVideosFromURL.ts) | `actor input [base]` | Link videos from source to target post IDs and set video covers. The command locks all posts by ID before checking administrator access to every affected group. Copies run in file order, so a target can supply videos to a later row. |
| [scripts/cloning/copyPostWithOutAnyVotingOrActivities.ts](src/scripts/cloning/copyPostWithOutAnyVotingOrActivities.ts) | `post group` | Copy one post to a group without votes or activities. |
| [scripts/cloning/deepCloneSerbianWBFromUrlScriptAndCreateLinks.ts](src/scripts/cloning/deepCloneSerbianWBFromUrlScriptAndCreateLinks.ts) | `domain admin input [base]` | Follow linked communities with the Serbian layout. |
| [scripts/cloning/deepCloneWBFromUrlScriptAndCreateLinks.ts](src/scripts/cloning/deepCloneWBFromUrlScriptAndCreateLinks.ts) | `domain admin input [base]` | Follow linked communities with the Russian layout. |
| [scripts/moveCommunityToDomain.ts](src/scripts/moveCommunityToDomain.ts) | `community domain` | Move a community and update the domain on its non-deleted points and activities, including blocked replies and inactive activities. Reopen affected destination domain feed intervals. |
| [scripts/moveGroupToCommunity.ts](src/scripts/moveGroupToCommunity.ts) | `group community` | Move a group or empty folder and update the community and domain on its non-deleted points and activities, including blocked replies and inactive activities. A folder with children, including soft-deleted children, stays in its community. The unowned shared news placeholder cannot be transferred. An ordinary community group with the same name may move. Refresh the old folder and its ancestors after detaching the group. Reopen affected destination community and domain feed intervals. |
| [scripts/movePostToGroup.ts](src/scripts/movePostToGroup.ts) | `post group` | Move a post and its non-deleted replies to an ordinary group. Changing groups clears the category and updates direct notification feed entries. |
| [scripts/movePostsToGroupsRecountGroupFromUrl.ts](src/scripts/movePostsToGroupsRecountGroupFromUrl.ts) | `input [base]` | Move post ID and ordinary group ID pairs, including blocked replies. Changing groups clears the category. Recount ordinary groups and communities, then refresh post and point totals in their nested folders. The command rechecks the sibling groups after locking the communities. If the group list changes, the entire batch restarts. After three unsuccessful attempts the command exits without committing any moves. |
| [scripts/undeleteGroupAndAllContent.ts](src/scripts/undeleteGroupAndAllContent.ts) | `group` | Restore the group, posts, replies, standalone news, comments, point revisions and votes. Only posts restored by this command regain their revisions. Publication states stay unchanged. If content arrives while the command acquires locks, it retries with the new selection up to three attempts in total. |
| [scripts/undeletePost.ts](src/scripts/undeletePost.ts) | `post` | Restore the post, points, point revisions and soft-deleted votes. Restoring a deleted post also restores its revisions. Ratings and notifications stay unchanged. |

Group and community transfers follow each discussion's current post, even when a reply or activity still names its previous group. An activity without a post follows its point. Standalone records use their collection keys. The commands repair conflicting group IDs on the content they move and update only the corresponding direct notifications.

## Cleanup and removal

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/cleanups/deleteAnonNotifications.ts](src/scripts/cleanups/deleteAnonNotifications.ts) | `[limit]` | Delete notifications for anonymous accounts at least three days old. Default 1000. |
| [scripts/cleanups/deleteLinkGroupsWithDeletedCommunities.ts](src/scripts/cleanups/deleteLinkGroupsWithDeletedCommunities.ts) | `[limit]` | Soft-delete link groups whose target community is unavailable. Default 1000. |
| [scripts/cleanups/deleteYearOldNotifications.ts](src/scripts/cleanups/deleteYearOldNotifications.ts) | `[limit]` | Delete notifications at least one year old. Default 1000000. |
| [scripts/cleanups/removeAllUsersFromHiddenPublicGroup.ts](src/scripts/cleanups/removeAllUsersFromHiddenPublicGroup.ts) | None | Remove memberships from the hidden group for domain-level points. |
| [scripts/clearAllEndorsementInGroup.ts](src/scripts/clearAllEndorsementInGroup.ts) | `group` | Clear endorsements and reset counters for all posts, including unpublished and archived posts. |
| [scripts/cloning/clearUsersForCommunitiesFromUrl.ts](src/scripts/cloning/clearUsersForCommunitiesFromUrl.ts) | `actor operation input [base]` | Set the displayed user count to one for the listed community IDs. The legacy operation argument is required. Memberships stay intact. |
| [scripts/deleteAllNewsFeeds.ts](src/scripts/deleteAllNewsFeeds.ts) | None | Truncate all news feed items and processed ranges across the database. |
| [scripts/deleteCategory.ts](src/scripts/deleteCategory.ts) | `category` | Soft-delete one category. |
| [scripts/deleteOldAppActivities.ts](src/scripts/deleteOldAppActivities.ts) | `firstId lastId` | Remove activity.fromApp records in this inclusive ID range. |
| [scripts/deletePostContactDataForCommunity.ts](src/scripts/deletePostContactDataForCommunity.ts) | `community` | Clear contact data on community posts. |
| [scripts/endorsementFraudDetection/bulkDeleteDuplicateEndorsmentsFromUrl.ts](src/scripts/endorsementFraudDetection/bulkDeleteDuplicateEndorsmentsFromUrl.ts) | `community input [--allow-singles]` | Remove duplicate endorsements from reviewed analysis rows and recount. The flag also permits single-vote removals. |
| [scripts/resetAllEndorsementsForGroup.ts](src/scripts/resetAllEndorsementsForGroup.ts) | `group` | Clear endorsements on published posts in the group. |

## Counts and schema changes

Community recounts include ordinary groups with a null folder flag. For a community with `recalculateCountersRecursively`, the recount follows community links and counts each reachable community once. Link groups and folders contribute no totals of their own. The recursive command reads existing group counters, so refresh stale group counters first.

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/changeCommunityGroupcount.ts](src/scripts/changeCommunityGroupcount.ts) | `community count` | Set the displayed group count. |
| [scripts/changeCommunityPostCount.ts](src/scripts/changeCommunityPostCount.ts) | `community count` | Set the displayed post count. |
| [scripts/changeGroupPostCount.ts](src/scripts/changeGroupPostCount.ts) | `group count` | Set the displayed post count. |
| [scripts/database/sync\_database.ts](src/scripts/database/sync_database.ts) | None | Synchronize the configured database schema and check the post search column. |
| [scripts/database/sync\_dev\_database.ts](src/scripts/database/sync_dev_database.ts) | None | Create a development database if missing, then synchronize it. Refuses production. |
| [scripts/recount/recount\_recursive\_communities.ts](src/scripts/recount/recount_recursive_communities.ts) | None | Recount configured recursive roots. Each linked community contributes once per root. |
| [scripts/recountALLCommunityGroupCounts.ts](src/scripts/recountALLCommunityGroupCounts.ts) | None | Update the number of groups in every community. |
| [scripts/recountAll.ts](src/scripts/recountAll.ts) | None | Refresh point and endorsement counts on posts in batches. |
| [scripts/recountCommunitesFromUrl.ts](src/scripts/recountCommunitesFromUrl.ts) | `input [base]` | Recount each distinct community ID listed in the CSV. |
| [scripts/recountCommunity.ts](src/scripts/recountCommunity.ts) | `community` | Refresh community and group counters. |
| [scripts/recountGroup.ts](src/scripts/recountGroup.ts) | `group` | Refresh group counters, including private surveys, ideas awaiting review and their initial points, published standalone news and comments, and announcements on published posts. Post debate counts stay separate. The command retries a changed selection up to three attempts in total. |
| [scripts/recountGroupNoUserChange.ts](src/scripts/recountGroupNoUserChange.ts) | `group` | Use the same recount and retry rules while keeping the displayed user count. |

## Translations and external jobs

| Source path | Arguments | Effect |
|---|---|---|
| [scripts/resetEnTranslationForGroup.ts](src/scripts/resetEnTranslationForGroup.ts) | `group` | Clear the language for English and Swedish posts and English points. |
| [services/engine/analytics/importer.ts](src/services/engine/analytics/importer.ts) | `[onlyUpdatePosts]` | Send analytics collections, or posts alone, using AC_ANALYTICS_BASE_URL, AC_ANALYTICS_CLUSTER_ID and AC_ANALYTICS_KEY. Post imports skip deleted groups and communities. Only published, non-deleted replies can supply a missing description. |
| [services/engine/moderation/fraud/FraudScannerNotifier.ts](src/services/engine/moderation/fraud/FraudScannerNotifier.ts) | None | Scan enabled communities and enqueue email to up to five administrators when the findings change. |
| [services/engine/recommendations/events\_importer.ts](src/services/engine/recommendations/events_importer.ts) | None | Send historical recommendation events when AC_ANALYTICS_POST_ACTIONS_ENABLED is true. Events can include IP addresses and user agents. |
| [services/scripts/translation\_clear\_language.ts](src/services/scripts/translation_clear_language.ts) | `kind id` | Clear the language of a point, post, group, community or domain. |
| [services/scripts/translation\_delete.ts](src/services/scripts/translation_delete.ts) | `indexKey` | Delete a translation cache entry. |
| [services/scripts/translation\_replace\_text\_from\_url.ts](src/services/scripts/translation_replace_text_from_url.ts) | `community locale input` | Apply literal search and replacement pairs without a header to current translations. The command locks discussions before their collections and retries a changed selection up to three attempts in total. If the selection keeps changing, it leaves the cache intact. |
| [services/scripts/translation\_update.ts](src/services/scripts/translation_update.ts) | `indexKey text` | Update a cached translation. |

## Input details

- For the Russian layout, use source community ID, link community ID, English name, Russian name and Kyrgyz name. For the Serbian layout, use source community ID, link community ID, Serbian name and English name. A fifth column is optional in the Serbian layout. Keep column counts consistent.
- The group settings modes are `onlyRegistrationQuestions`, `onlyRegistrationQuestionsAndOneTimeLogin`, `configurationObject` and `everything`. The CSV identifies the source first and destination second. The actor must administer the affected collections.
- The duplicate endorsement command reads the CSV produced by `analyseEndorsementsForCommunity`. Review the selected IDs before applying it. Each row is reconciled with the database. The default retains a vote in each matching set of IP address, post and user agent. If a selected group has left the community, the command stops before removing votes. Generate and review a new report for the intended community. If another group joins during locking, the command retries up to three attempts in total so the recount includes it.
- The analytics import wrapper [runImporter.sh](src/services/engine/analytics/runImporter.sh) gets the endpoint, cluster and credential from the environment. The release archive contains the compiled module. Schedule that module directly if the wrapper is unavailable.
