# 03: Check nothing of TinCan's is left on Node 22

**What to build:** Nothing is built. This checks with AWS that ticket 02 did in production what it did in the sandbox, and records the answer. The pull request holds only this ticket file. (Spec: Testing Decisions, last point; stories 15 to 17.)

**Blocked by:** 02

**Status:** done

**Read first:** the spec's "Further Notes", for the command and for which function names are TinCan's; ticket 02's Comments.

Uses the AWS credentials on this machine, read-only. If they don't work, ask the owner to run the command, by "Guiding the owner".

- [x] Production is ticket 02's commit or a later one: its deploy succeeded, and the deployed-commit marker on the live web app says so
- [x] The email's command, run for us-east-1, lists no function of TinCan's, in production or in the sandbox. The listing of TinCan's functions with their runtimes is in Comments, with no account id
- [x] The hourly refresh has run at least once on Node 24 with no error, by its CloudWatch invocations and errors since the deploy
- [x] For each of the other functions, Comments say whether it has been invoked since the deploy and whether it errored. One not yet invoked is listed as not yet exercised, and that does not hold up `done`
- [x] Anything of TinCan's still on Node 22, or erroring on Node 24, becomes a new ticket in this feature. It is not fixed here
- [x] Comments say what in the account is still on Node 22 and belongs to other apps, so the owner knows why AWS's reminders continue

## Comments

### 2026-12-02 02:40 UTC: production checked, refresh still to come

All read-only, with the AWS credentials on this machine, us-east-1.

**Production.** Amplify job 83 on `main` built `2beddf5` (the merge of #94, tickets 01 and 02) and succeeded, 02:28:47 to 02:35:56 UTC. The live `deployed-commit.txt` on `main.d1s9jkcv1hp6j9.amplifyapp.com` names `2beddf51f7df9b522d27505aba8349882e4b508f`.

**The email's command** (`--function-version ALL`, `Runtime=='nodejs22.x'`) lists 40 functions. None starts `amplify-d1s9jkcv1hp6j9-` or `amplify-tincan-`. TinCan's functions (`list-functions --function-version ALL`; every one is `$LATEST` only):

| Function | Production | Sandbox |
| --- | --- | --- |
| subscribe | nodejs24.x | nodejs24.x |
| unsubscribe | nodejs24.x | nodejs24.x |
| ingest-feed | nodejs24.x | nodejs24.x |
| refresh-feeds | nodejs24.x | nodejs24.x |
| search-podcasts | nodejs24.x | nodejs24.x |
| search-episodes | nodejs24.x | nodejs24.x |
| keep-episode | nodejs24.x | nodejs24.x |
| top-podcasts | nodejs24.x | nodejs24.x |
| stage-download | nodejs24.x | nodejs24.x |
| Amplify's branch linker (`index.handler`) | nodejs24.x | none (sandbox has no linker) |
| CDK provider framework for the branch linker (`framework.onEvent`) | nodejs24.x | none |
| TableManagerCustomProvider (two, Amplify's) | nodejs24.x | nodejs24.x |
| CustomS3AutoDeleteObjects (the CDK's) | nodejs24.x | nodejs24.x |
| CustomCDKBucketDeployment (the CDK's) | python3.13 | python3.13 |

The nine functions and the branch linker show last-modified 02:32 to 02:33 UTC, inside job 83: the deploy moved them. The linker's provider framework, the table managers and the auto-delete provider were already on 24 from earlier deploys (the CDK picks the newest Node it knows for its own providers).

**Since the deploy** (CloudWatch `Invocations` and `Errors`, from 02:33 UTC, and each log group's last event), at 02:40 UTC no TinCan function in production has been invoked: none of the nine, nor the branch linker or the providers. So every one is **not yet exercised**, with no errors. The last runs before the deploy, on Node 22: refresh-feeds and stage-download at 02:00 UTC, search-episodes at 01:08 UTC.

**The hourly refresh** runs at the top of each hour, UTC (EventBridge Scheduler, `cron(0 */1 * * ? *)`, no flexible window). Its first run on Node 24 is due **03:00 UTC**. Not yet checked: see the next comment.

**Other apps still on Node 22.** All 40 functions the email's command lists belong to six other Amplify apps; none is outside Amplify:

| App | Functions on nodejs22.x |
| --- | --- |
| Wellbeing-App | 7 (incl. its branch linker) |
| Wellbeing-App-2 | 7 (incl. its branch linker) |
| family-photo-app | 6 (incl. its branch linker) |
| Personal-Command-Center | 8 (incl. its branch linker) |
| Personal-Command-Center's sandbox | 2 |
| Andy-Job-Board | 2 (incl. its branch linker) |
| Susan-Appointment-Calendar | 8 (incl. its branch linker) |

FilmHub, the eighth app, has none. These are the spec's Out of Scope list, and why AWS Health's reminders continue.

**New tickets:** none so far. Nothing of TinCan's is on Node 22, and nothing has errored.

### 2026-12-02 03:08 UTC: the hourly refresh ran on Node 24

**refresh-feeds**, since the deploy (from 02:33 UTC): CloudWatch `Invocations` 1, `Errors` 0. Its log shows `INIT_START Runtime Version: nodejs:24.mainline`: the 03:00 UTC run started on Node 24 and did not error.

**The other functions**, same window: stage-download was invoked once, with 0 errors. Every other TinCan function in production (the other seven of ours, the branch linker and its provider, the table managers, the auto-delete provider) has 0 invocations and 0 errors: **not yet exercised**.

**New tickets:** none. Nothing of TinCan's is on Node 22, and nothing has errored on Node 24.
