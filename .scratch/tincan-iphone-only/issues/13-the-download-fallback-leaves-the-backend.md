# 13: The download fallback leaves the backend

**What to build:** The backend stops offering to stage a copy of an episode for a browser that a publisher's host turns away. Only the web's downloads ever asked for it, and they are gone. Its function, its table, its bucket and the three AWS packages it alone used are removed, in the sandbox first and then in production. The iPhone app's downloads are unchanged: they never used it. (Spec: "The download fallback leaves the backend"; stories 1, 7, 8, 16.)

**Blocked by:** 12

**Status:** done

**Read first:** the spec's "Implementation Decisions" on the fallback; `amplify/backend.ts`; `amplify/data/resource.ts`; `amplify/downloads/` and its function; `amplify/runtime/runtime.ts` and `amplify/alerts/alerts.ts`, which reach every function by themselves; the Node 24 feature's ticket 02, as prior art for proving a backend change in the sandbox.

- [x] Confirm first that nothing in the client or in Swift asks for download staging. If anything does, stop and say so
- [x] Gone from the backend: the staging function, the staging model and its table, the staging bucket with its cross-origin rule and lifecycle rule, and their permissions and settings
- [x] Gone from the client: the data API's staging call and watch, and their types
- [x] The three AWS packages that only the fallback used are no longer dependencies, and the lockfile is unchanged by an install afterwards
- [x] The fallback's tests and its stand-ins are gone. No other backend test changes
- [x] The Node version rule and the alerts are left as they are. If the rule's branch for functions made as raw resources now has nothing to act on, it stays anyway: the rule is not to need tending
- [x] The sandbox deploys from this branch (`npx ampx sandbox --once`), using the AWS credentials on this machine. If they don't work, ask the owner, by "Guiding the owner"
- [x] In the sandbox afterwards, the staging function, table and bucket are gone, and the other functions and tables are as they were. The listing, with no account id, is in this ticket's Comments
- [x] Whether Amplify deleted the model's table without being told to is recorded in Comments. If it refused, what it needed is recorded, and done the same way for production
- [x] In the sandbox, a function that only reads (podcast search or top podcasts) is invoked and answers
- [x] The README's "Offline" no longer describes the download fallback, and the iPhone notes no longer mention the staging bucket
- [x] The pull request says what merging does: production's staging function, table and bucket are deleted; the bucket empties itself and the table holds only records under a day old, so nothing of the owner's is lost; a failed deploy rolls back and leaves them; the web app can no longer be brought back whole by reverting ticket 07
- [x] `npm run check` is green

## Comments

### 2026-12-07: built, and proven in the sandbox

**Checked first.** Nothing in the client or in Swift asked for download staging. `stageDownload` was declared in `src/services.ts`, made in `src/amplifyServices.ts` and faked in `src/test/fakes.ts`, and nothing called it. The only other mention was one iPhone test asserting that no copy was asked for. No Swift file mentions staging or preparing; native code reports only `unavailable`, `noSpace` and `other`.

**What went.** Backend: `amplify/downloads/`, `amplify/functions/stage-download/`, the `DownloadStaging` model, its status enum and the `stageDownload` mutation, the function's data access, the staging bucket with its CORS and lifecycle rules, its grants and `STAGING_BUCKET`, the table's time to live and the function's no-retry setting. Client: `stageDownload`, its record watch and poll, `StagingState` and `SettledStaging`, and with them what only a staged download could show: the `notPrepared` failure, `preparing` on a download and "Preparing download…". Test stand-ins: `amplify/test/stagingFakes.ts` and the fake data API's staging. The iPhone test that asserted no copy was asked for keeps its other checks (the message, and trying again), under a name that says so. `@aws-sdk/client-s3`, `@aws-sdk/lib-storage` and `@aws-sdk/s3-request-presigner` are no longer dependencies. The first two stay in the lockfile as dev-only packages that Amplify's backend tooling brings. `amplify/runtime/runtime.ts` and `amplify/alerts/alerts.ts` are unchanged. The rule's raw-resource branch still has something to act on: Amplify's own buckets keep the CDK's auto-delete function.

Tests: 965 → 951, the stager's 14.

**Sandbox.** Deployed from this branch with `npx ampx sandbox --once` on Node 24.23.0, in 140 s, with no prompt. Read with the AWS CLI in us-east-1. Names are shortened; no account id.

| | Before | After |
| --- | --- | --- |
| stage-download function | present | gone |
| `DownloadStaging-<api>-NONE` table | present (0 items, no deletion protection) | gone (`ResourceNotFoundException`) |
| staging bucket (`…downloadstagingbucket…`) | present (empty) | gone (`HeadBucket` 404) |
| stage-download's hourly schedule | present | gone |

The other functions afterwards, all `nodejs24.x` except the CDK's bucket deployment (`python3.13`), as before: subscribe, unsubscribe, ingest-feed, refresh-feeds, search-podcasts, search-episodes, keep-episode, published-chapters, transcript, top-podcasts, preview-podcast, two TableManagerCustomProvider (Amplify's), CustomS3AutoDeleteObjects and CustomCDKBucketDeployment (the CDK's). Tables afterwards: Category, Episode, EpisodeState, Podcast and SubscribeRequest, as before. The Podcast table still holds the one podcast ticket 10 subscribed to (The Daily), with 72 episodes.

**Amplify deleted the model's table by itself.** Removing the model from the schema was enough: CloudFormation deleted the `DownloadStaging` nested stack and its `Custom::AmplifyDynamoDBTable`, and the table went with it. Nothing else was needed. Production's table is the same kind (read only: no deletion protection, time to live on `expiresAt`, 0 items), so the pipeline's deploy should delete it the same way.

**A function that only reads.** search-podcasts, invoked with `{"arguments":{"term":"radiolab"}}`: status 200, no function error, `found` with 20 podcasts, the first "Radiolab" by WNYC Studios.
