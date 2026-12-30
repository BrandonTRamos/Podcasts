# Automatic preparation on EC2

The existing refresh function handles scheduled and manual refreshes. Automatic work is limited to the configured Listener’s verified public favorites. The same Listener can also request one dated Library episode from a verified public show, including an older release or a nonfavorite. The separate, server-only pilot gate still governs analysis, publication and playback. No app setting can opt another Listener in.

## One episode

The [request handler](../../../amplify/favoriteJobs/requests.ts) accepts only an episode ID. It checks the authenticated Listener against the deployment and the live pilot gate. It verifies the current subscription, public feed, episode and enclosure before committing a job. The request does not change favorites or the refresh calendar. An existing recording blocks a new edit until the storage service removes the old row, which can be later than playback expiry. Automatic jobs still require a favorite through publication.

A request shares the episode’s job key with hourly work. A new request ID allows another attempt after failure or expiry once the recording row is gone. Repeated taps on pending work do not reset attempts. Daily spending limits and cooldowns apply across requests. If the host is shutting down, the next status check retries the wake for due requests. The ordinary refresher also recovers missed wakes.

The status query returns the worker’s availability and owned pending episode IDs with queued or processing status. Only the prepared recording index can confirm online readiness.

## Delivery

Merge through the normal pull request pipeline. A production Amplify build synthesizes both stacks in the same CDK app. The [host construct](../../../amplify/favoriteJobs/host.ts) includes [the retained CloudFormation resources](host.yaml) under their original logical IDs. It publishes the compiled worker, runtime pins and installer as one content-addressed CDK asset. Run the normal Amplify deployment for rollback by reverting the change through a PR. No per-merge SSM command, EC2 start or manual stack update is required.

The stopped instance reads the deployed release descriptor in Parameter Store at boot. It checks the SHA-256 before replacing its cached bundle. The [installer](install.py) replaces only changed files, including Node and Codex when their pinned digests change. A running episode finishes on the version it started with. The next boot picks up the new version. A failed download or digest check stops that boot. The login and SQLite state stay on the encrypted root disk, outside the package.

The production branch uses the existing private `PREPARED_AUDIO_LISTENER_ID` and `TINCAN_FAVORITE_HOST`, a JSON object with these deployment inputs.

- `Image`, `Vpc` and `Subnet` select an Ubuntu 24.04 x86-64 image and a subnet with internet access. Pin the AMI. Replacing a host requires a planned login transfer.
- `Episodes`, `Podcasts`, `Gate`, `Recordings`, `Bucket` and `Index` are the physical resources in the same backend as prepared playback. Verify the app, branch and account before configuring them. The worker stack has no reverse dependency on the data stack. The Lambda receives the new table and instance references from CDK.
- These settings are private. Never put IDs from the live account, login files, enclosure addresses, signed URLs or private feeds in Git, user data, build output or job records. Never make the ChatGPT session available to PR builds.

Sandboxes and branches without this configuration have no worker. Keep termination and deletion protection enabled. The instance profile can manage its own Listener’s job partition, read the pilot gate and the current package, and assume an episode role. That role uses session tags to constrain reads to one episode and one podcast. The media subprocess runs unprivileged with instance metadata blocked. The Codex process receives no AWS credentials.

## State and recovery

The private job table is partitioned by `listenerId`. The operator installs a `control` row with numeric `revision` and a `state` map. Set `instance` to the physical EC2 ID, `mode` to `off`, `phase` to `idle`, `generation` to zero and `calendar` to the prior favorites snapshot. The calendar uses epoch milliseconds for `at`, `through` and each show’s `since` cutoff. A fresh installation starts with the current time and no earlier cutoffs. An absent row disables processing. Every operator state change must condition on the previous revision and advance it.

- `probe` requests one read-only access check on the next eligible refresh. The host verifies ChatGPT authentication, quota, native audio, Astra Medium and tool isolation without sending audio. A successful check records `verifiedAt` and the release digest, switches to `off` and powers down.
- For cutover, wait for any active local preparation to finish. Hold the same manual and favorites lock, disable the local favorites timer, carry over its last successful calendar, and switch the verified, stopped host to `active`. Do not leave two scheduled publishers enabled. Check `lastRefresh`, active jobs, the deployed release and stopped state after the first hourly refresh. A manual refresh writes `lastRefresh` only when it adds or removes a favorite.
- `job#` records carry no media addresses. `seen#` receipts survive the prepared recording’s expiry. A generation check protects the shutdown decision. The next refresh reconciles due or abandoned work even when every feed responds with HTTP 304. The remote claim and SQLite lease both last 30 minutes, with renewal. The existing worker handles adaptive clip limits, retries, UTC daily limits and provider cooldown.
- A host cannot be started more than 24 times per UTC day through this dispatcher. A guest deadline, a separate boot guard, and checks for failed startup, stalled work or failed shutdown limit charges. A watchdog intervention selects `fault`. Recurring faults and missing login surface through the existing refresh failure alarm after the feed writes finish.
- A lost sign-in pauses dispatch in `login`. To repair it, enter `maintenance` with the stopped host in `idle`, start it and connect through SSM Session Manager. The maintenance window lasts at most 20 minutes. Run `sudo -u tincan -H /opt/tincan/codex login --device-auth` in a private session. Keep codes out of command history and logs. Switch to `off`, wait for shutdown and repeat the probe before resuming.
- To return to local scheduling, set `off`, reconcile outstanding jobs and ready records, confirm EC2 is stopped, then restore the local timer. Never discard the local journal. One-off preparation and playback remain available independently.

To add more Listeners later, introduce explicit per-account consent, eligibility and credential isolation, fair budgets, table permissions and client settings. Changing the single pilot ID or enabling a shared subscription for other accounts would not supply those controls.
