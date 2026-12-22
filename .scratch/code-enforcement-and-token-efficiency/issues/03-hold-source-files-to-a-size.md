# 03: Hold source files to a size

**What to build:** `npm run lint` fails when a source file that isn't a test passes 800 lines, in TypeScript, CSS or Swift. The six files already over it can't grow.

**Blocked by:** 01

**Status:** done

**Spec stories:** 12, 13, 14, 15, 16, 17

[Spec](../spec.md)

- [x] The six files the spec names are listed with their line count on the day as their ceiling. No other file is.
- [x] It fails for a file over its limit or ceiling, a listed file that now fits in 800, and a listed file that is gone. It names the file, its size, its limit and what to do.
- [x] Tests, fakes and fixtures are exempt, in all three languages.
- [x] It runs in `npm run lint`, so in CI and before a deploy, with no new workflow step.
- [x] Tests in the builds project run it on a made-up tree and cover each case in the spec's Testing Decisions.
- [x] The script, its test and its list don't count as iPhone build inputs.

## Comments

- The check is `scripts/sourceSize.ts`, and the ceilings are in `scripts/sourceCeilings.ts`. Keep the blank line between entries there: without it, git reports a conflict when two branches change neighbouring entries.
- It reads the files git knows of and new ones not yet added, but not ignored ones such as builds. A listed file that is moved counts as gone, and the limit of 800 holds at its new path.
- Exempt are `*.test.ts(x)`, `*.fake.ts`, and everything under a `test/` or `AppTests/` folder. The repo's fakes and fixtures are all there. A Swift test target with another name would have to be added.
- The filter's tests show that the three files alone start no Mac job. This ticket's own pull request does start them, as it changes `package.json`.
