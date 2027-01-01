# TinCan on Xcode Cloud

GitHub Linux runs CI, the disposable audio worker tests and the web build and sync for every PR. On main, [the push check](signed-builds.md) compares the iPhone app with the last successful upload before requesting an archive. Qualifying pushes, renewals after 45 days without a successful main release, and authorized manual runs use the same release workflow.

## Activation on December 25, 2026

[PR #293](https://github.com/BrandonTRamos/Podcasts/pull/293) enabled the Apple workflows. The [routed PR run](https://github.com/BrandonTRamos/Podcasts/actions/runs/51865821610) confirmed Apple build 104 on the PR head, with 540 tests passing and both GitHub Mac jobs skipped. The [internal pilot](https://github.com/BrandonTRamos/Podcasts/actions/runs/51864967435) delivered build 103 only to Owner. The [first automatic main release](https://github.com/BrandonTRamos/Podcasts/actions/runs/51866685198) started from the merge.

## Validation

**TinCan Checks** has no secrets or distribution. It accepts manual branches and PR changes targeting main, with automatic cancellation. Keep the Apple file rules aligned with `nativeInput` in `scripts/iphone/needsRelease.ts`. Include the iOS tree, iPhone scripts, synthetic pilot recordings, dependency and build files, and iPhone workflows. Ordinary screen edits and notes use only Linux on PRs. Renames count at both paths.

The single macOS Test action uses AppTests and `TINCAN_MODE=checks`. The pre-build script installs Node 24, syncs the checkout, checks for native drift, compiles Release unsigned for iPhone and inspects the built app, including background audio. The test machine can have no checkout. Bundle recordings and manifests in AppTests only. The post-build script requires a passing test result. Do not enable credentials, automatic distribution or shared secrets here.

The pilot confirmed `XCODE_CLOUD_PR_APP=xcode-cloud` and `XCODE_CLOUD_PR_CONTEXT=App | TinCan Checks` on the PR head. Apple posts commit statuses as `xcode-cloud[bot]`. Keep **Confirm Xcode Cloud checks** required alongside the original checks. The Linux job waits for that exact SHA, context and app. A missing or unsuccessful result fails the check. Missing routing configuration stops the job. Only confirmed exhaustion selects a GitHub Mac.

## Internal distribution

**TinCan Internal Release** is restricted to manual branch builds on main and **Branches beginning with** `ticket/`. Disable the enrollment wizard’s Default workflow. Keep generated enrollment metadata out of Git. Use the TinCanCloud shared scheme, automatic Cloud signing, one iOS archive, TestFlight (Internal Testing Only) and only the Owner group in the internal post-action. TinCan uses background audio and has no APNs entitlement.

Use `TINCAN_MODE=release` and a secret `TINCAN_ARTIFACT_TOKEN` only in this workflow. Rotate the expiring fine-grained GitHub token in its Environment section. Grant only Podcasts, Actions read and mandatory Metadata read. Never put it in shared variables. Keep GitHub’s existing protected environment, branch policies, signing credentials, listener ID and release threshold in place.

Linux validates production configuration and waits for compatible Amplify outputs on main. It gets the [workflow repository](https://developer.apple.com/documentation/appstoreconnectapi/get-v1-ciworkflows-_id_-repository) from `XCODE_CLOUD_RELEASE_WORKFLOW`, checks its owner and name, resolves the branch, and requests one archive. Before signing, the clone hook requires the matching live GitHub run, event, branch, commit, attempt and run-specific authorization. It checks the web artifact’s ownership and SHA-256 before extracting it. The archive hook checks the app, web tree, both configuration files and embedded TinCanRelease marker.

Keep `IPHONE_RELEASE_READY=true` and `XCODE_CLOUD_RELEASE_READY=true`. A manual ticket build is a real internal upload. The `cloud_pilot` input also permits a one-off Apple archive during initial setup. The dispatcher matches Apple’s run, commit, build ID, build number, iOS version and internal testing state. Only eligible main uploads enter the separate [listener assignment](builds-and-signing.md#internal-listener-distribution-private-libraries-ticket-07). The cutoff applies to the authorizing GitHub run. Never add listeners to the Apple post-action.

If an upload is uncertain, inspect Apple’s queue, uploads and group membership first. Cancelling GitHub does not cancel a remote archive. Repair a missing assignment without another upload. Only rerun the failed listener job if the uploader already succeeded.

## Shared quota

The team shares 25 hours across products. Apple documents [usage reports](https://developer.apple.com/documentation/xcode/reviewing-xcode-cloud-usage-data/) and [build results](https://developer.apple.com/documentation/appstoreconnectapi/build-runs), with no documented reliable exhaustion signal. Do not switch on failed builds, timeouts, throttling or authentication errors.

After confirming exhaustion and ruling out pending uploads, set the repository variable `XCODE_CLOUD_QUOTA` to the team’s UTC reset and TinCan’s last Apple integer, for example `2027-01-25T19:43:00Z/107`. Use the same reset for affected apps but each app’s own number. Never copy a different product’s sequence. Start a fresh run. The backup signs with the existing manual Release configuration as `107.<run>.<attempt>`, between Apple builds 107 and 108. PR triggers in Apple are independent of the GitHub routing decision. At renewal new runs return to Apple automatically. Clear the expired variable when convenient.

Exercise the clock, rejected errors, handoff, dispatch and listener guards offline with `npm test -- scripts/iphone` and `python3 -B scripts/iphone/receive_test.py`.
