Terse replies. PRs only. Never commit to main.

From root before unfamiliar work (delegates too), run `node scripts/nav.ts "topic"` (`graphify query … --budget 600`). For shared changes check `graphify callers NAME` or `graphify affected NAME`. Verify in source. Fall back to `rg`.

Search first. Read matching ranges once (`node scripts/read.ts FILE:LINE`). `git diff --stat` before focused diffs.

[Setup](docs/agents/navigation.md) once per clone. [Tests](docs/tests.md). Keep graphs local. Run `graphify update .` if missing/stale and before uncommitted handoff.

Read first when relevant.

- [Tickets (including next), triage, owner help](docs/agents/issue-tracker.md). One step then wait. Never request secrets in chat.
- [iPhone](docs/iphone/README.md) for iPhone tickets, workflows, `ios/` and `scripts/iphone/`.
- [Domain decisions](docs/agents/domain.md).
