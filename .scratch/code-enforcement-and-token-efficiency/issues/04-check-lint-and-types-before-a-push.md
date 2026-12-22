# 04: Check lint and types before a push

**What to build:** A push stops within seconds if lint or types fail. One setup command installs this beside the Graphify hooks.

**Blocked by:** 01

**Status:** ready-for-agent

**Spec stories:** 18, 19, 20, 21, 22

[Spec](../spec.md)

- [ ] The hook runs lint and the typecheck, and not the tests. A failure stops the push and shows the error.
- [ ] With no packages installed it warns and lets the push go. A push that only deletes branches runs nothing.
- [ ] The setup script installs it on a new clone and where only the refresh hooks exist, and can be run again safely.
- [ ] A hook that differs is left alone and reported, and nothing is half installed.
- [ ] It works from a linked worktree, checking that worktree.
- [ ] `AGENTS.md` names the hook in the line about setup.
- [ ] Tests in the builds project cover these in a temporary repository, with stand-ins for `graphify` and `npm`.
