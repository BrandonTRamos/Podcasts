# 04: Check lint and types before a push

**What to build:** A push stops within seconds if lint or types fail. One setup command installs this beside the Graphify hooks.

**Blocked by:** 01

**Status:** done

**Spec stories:** 18, 19, 20, 21, 22

[Spec](../spec.md)

- [x] The hook runs lint and the typecheck, and not the tests. A failure stops the push and shows the error.
- [x] With no packages installed it warns and lets the push go. A push that only deletes branches runs nothing.
- [x] The setup script installs it on a new clone and where only the refresh hooks exist, and can be run again safely.
- [x] A hook that differs is left alone and reported, and nothing is half installed.
- [x] It works from a linked worktree, checking that worktree.
- [x] `AGENTS.md` names the hook in the line about setup.
- [x] Tests in the builds project cover these in a temporary repository, with stand-ins for `graphify` and `npm`.

## Comments

**2026-12-22, what counts as installed.** The hook looks for `node_modules/.package-lock.json`, which npm writes once an install has finished. The folder alone proves nothing, as the compiler keeps its cache there.

**2026-12-22, the refresh hooks.** Their text is unchanged, byte for byte. Setup compares whole files, so a clone that has them would otherwise refuse the new hook. A test holds the old text. For the same reason, a later change to the pre-push hook makes setup report the installed one as different, and it must be deleted by hand first.

**2026-12-22, run on this repo.** The hook's own text was run by hand in this worktree with the real `npm`, and passed. It took 53 seconds with other sessions keeping the machine busy (load over 20 on 22 cores), so the spec's 18 seconds wasn't reproduced. It wasn't installed in the real clone, whose hooks other worktrees share. The owner or an agent runs `bash scripts/setup-graphify.sh` there once this is on `main`.
