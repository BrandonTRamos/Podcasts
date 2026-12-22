# 03: Hold source files to a size

**What to build:** `npm run lint` fails when a source file that isn't a test passes 800 lines, in TypeScript, CSS or Swift. The six files already over it can't grow.

**Blocked by:** 01

**Status:** ready-for-agent

**Spec stories:** 12, 13, 14, 15, 16, 17

[Spec](../spec.md)

- [ ] The six files the spec names are listed with their line count on the day as their ceiling. No other file is.
- [ ] It fails for a file over its limit or ceiling, a listed file that now fits in 800, and a listed file that is gone. It names the file, its size, its limit and what to do.
- [ ] Tests, fakes and fixtures are exempt, in all three languages.
- [ ] It runs in `npm run lint`, so in CI and before a deploy, with no new workflow step.
- [ ] Tests in the builds project run it on a made-up tree and cover each case in the spec's Testing Decisions.
- [ ] The script, its test and its list don't count as iPhone build inputs.
