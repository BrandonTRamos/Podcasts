# 02: Every backend function runs on Node 24

**What to build:** Every Lambda function in TinCan's backend runs on Node 24: our nine, Amplify's branch linker, and any added later, with no runtime to set on each. Proven in the sandbox before the pull request is ready. Merging it deploys it to production. (Spec: "The backend's version is one rule over the whole backend"; stories 1 to 5, 8, 11 to 13, 18, 20.)

**Blocked by:** 01

**Status:** done

**Read first:** the spec, all of it; `amplify/alerts/alerts.ts` and its tests, which are the prior art for both the rule and how to test it; `amplify/backend.ts`.

- [x] A new backend module holds the backend's Node version, 24, and the rule. The backend definition applies it once
- [x] At synthesis, every Lambda function whose runtime is a Node.js one older than the backend's version is raised to it. Nested stacks are covered, and so are functions made after the rule is applied
- [x] A function on that version or a newer one is unchanged. A function on another language is unchanged
- [x] Tests assert each of those on the synthesized template of a made-up stack, as the alerts tests do
- [x] A test fails when the Node version file and the backend's version differ
- [x] No function definition names a runtime
- [x] The alerts tests' made-up function is no longer on Node 22
- [x] `npm run check` is green
- [x] The sandbox deploys from this branch (`npx ampx sandbox --once`), using the AWS credentials on this machine. If they don't work, ask the owner, by "Guiding the owner"
- [x] In the sandbox, none of TinCan's functions is on `nodejs22.x`: the listing, with each function's runtime and no account id, is in this ticket's Comments
- [x] In the sandbox, a function that only reads (podcast search or top podcasts) is invoked and answers, and does not fail to start. What was invoked and what came back is in Comments
- [x] The README has a short section on the Node version: the two places it is said, the test that holds them equal, how to move to the next version, and the command that asks AWS what is still on an old one
- [x] The pull request says what merging does: production's ten functions change runtime in place; a failed deploy leaves them on 22; undoing it afterwards is the README's "Roll back to a previous commit"; the failure alerts email the owner if a function starts erroring

## Comments

### 2026-12-01: built, and proven in the sandbox

The rule is `raiseNodeVersion` in `amplify/runtime/runtime.ts`, a CDK aspect applied once to `backend.stack` in `amplify/backend.ts`. It raises any `nodejsNN.x` runtime below `BACKEND_NODE_VERSION` (24) at synthesis.

Sandbox (`amplify-tincan-brandon-sandbox`) deployed from this branch with `npx ampx sandbox --once`, on Node v24.23.0. It went from three functions (from an older deploy) to all nine. Runtimes afterwards (`aws lambda list-functions --region us-east-1`, names starting `amplify-tincan-`):

| Function | Runtime |
| --- | --- |
| subscribe | nodejs24.x |
| unsubscribe | nodejs24.x |
| ingest-feed | nodejs24.x |
| refresh-feeds | nodejs24.x |
| search-podcasts | nodejs24.x |
| search-episodes | nodejs24.x |
| keep-episode | nodejs24.x |
| top-podcasts | nodejs24.x |
| stage-download | nodejs24.x |
| TableManagerCustomProvider (two, Amplify's) | nodejs24.x |
| CustomS3AutoDeleteObjects (the CDK's) | nodejs24.x |
| CustomCDKBucketDeployment (the CDK's) | python3.13 |

The email's command (`--function-version ALL`, `Runtime=='nodejs22.x'`) lists no function whose name starts `amplify-tincan-`. A sandbox has no branch linker (Amplify makes it only for a branch deploy), so production is where that one is seen moving (ticket 03).

Invoked search-podcasts, cold, with `{"arguments":{"term":"radiolab"}}`: status 200, no function error, init 800 ms. It answered `{"outcome":"found","podcasts":[…]}` with 20 podcasts, the first "Radiolab" by WNYC Studios.

### 2026-12-01: review fixes

The rule now also raises functions made as raw `AWS::Lambda::Function` resources (the CDK's own providers, such as S3's auto-delete objects), not only `CfnFunction`s; a test covers it. Non-Node runtimes are skipped explicitly, and the `nodejsNN.x` format is written once. The module moved to `amplify/runtime/runtime.ts`; the fake `lambda` test helper is shared in `amplify/test/lambda.ts`; the comment in `amplify/backend.ts` is now a pointer to the module.
