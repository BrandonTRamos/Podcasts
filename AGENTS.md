Terse replies. PRs only. Never commit to main.

Before unfamiliar work (delegates too), use the automatic TinCan discovery results for your task. If absent or off-topic, run `node scripts/nav.ts "topic"` from root (`graphify query … --budget 600`). For shared changes check `graphify callers NAME` or `graphify affected NAME`. Verify in source. Fall back to `rg`.

Search first. Read matching ranges once (`node scripts/read.ts FILE:LINE`). `git diff --stat` before focused diffs.

[Setup](docs/agents/navigation.md) once per clone. [Tests](docs/tests.md). Keep graphs local. Run `graphify update .` if missing/stale and before uncommitted handoff.

Read first when relevant.

- [Tickets (including next), triage, owner help](docs/agents/issue-tracker.md). One step then wait. Never request secrets in chat.
- [iPhone](docs/iphone/README.md) for iPhone tickets, workflows, `ios/` and `scripts/iphone/`.
- [Domain decisions](docs/agents/domain.md).

## Deployment monitoring

When you merge a change that should deploy, confirm that every expected deployment starts for the merged commit. Follow each target through all stages, including downstream jobs, rollout, and applicable live checks. If a stage fails, stalls, or never starts, inspect the logs, fix the cause within your authority, and retry safely. Follow any corrective release through the same checks. Report success only after verifying the deployed revision and all required checks for every target. If blocked, report what passed, what remains unverified, and the specific action needed to continue.
