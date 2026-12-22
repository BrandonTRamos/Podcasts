# Code enforcement and agent token efficiency

Status: ready-for-agent

Vocabulary: see `CONTEXT.md`. "Agent" here is a coding agent working in this repo. "Owner" is the person who runs the project, as in `docs/agents/issue-tracker.md`.

This changes how the repo is worked on. Nothing a **Listener** sees or hears changes.

## Problem Statement

Agents write and merge most of this repo's code, so its rules hold only where a machine checks them. The strict types, the lint and the four required checks on `main` do that well. Other rules are only written down, or not written at all: which modules may talk to Amplify or Capacitor, that every promise is handled, and how large a file may grow. Swift has no size check or linter. An agent also learns of a lint or type error only from CI, minutes after pushing.

Agents also spend much of their budget reading. In 210 local Claude transcripts of this project, shell output came to about 48 million characters:

| Shell output | Share |
| --- | --- |
| Reading source | 46% |
| Reading docs and tickets | 20% |
| Git diffs | 15% |
| Tests, lint, types and builds | 5% |
| Searches | 4% |

A few very large files and long documents account for a good part of that. The code graph, meant to save reading, answers partly with finished specs. The median session holds about 46,000 tokens at its first call, of which this repo's own instructions are only about 240 words.

## Solution

Rules that matter are checked by `npm run check`, so they hold on every machine, in CI and before a deploy. Lint and types also run before a push. No source file outside the tests can grow past a limit, and those already past it can't grow at all.

An agent finds the right place from an index or the graph, and reads a small file or a short document instead of a large one. The owner's own Claude setup loads only what this project uses.

## User Stories

### Rules checked by a machine

1. As the owner, I want documented architecture rules checked automatically, so that they hold whichever agent writes the code.
2. As the owner, I want import cycles refused, so that modules stay possible to read one at a time.
3. As the owner, I want Amplify's client reached only from the modules that adapt it, so that the screens keep depending on the services interface.
4. As the owner, I want Capacitor reached only from the native adapters, so that the bridge to Swift stays in one place.
5. As an agent, I want a refused import to say which seam to use instead, so that I fix it without searching.
6. As the owner, I want unused variables and parameters refused in the backend as they already are in the client, so that both follow one standard.
7. As a Listener, I want a failed save or load to be handled, so that my change isn't lost silently.
8. As an agent, I want an unhandled promise to fail lint, so that I notice it before review.
9. As an agent, I want a switch that misses a case to fail lint, so that adding a kind of change shows me every place that must handle it.
10. As an agent, I want the new rules to have few false alarms, so that I don't learn to silence them.
11. As a reviewer, I want every silenced finding to give its reason, so that I can judge it.

### File size

12. As an agent, I want source files kept to a readable size, so that reading one doesn't use up my context.
13. As the owner, I want files already over the limit frozen at their size, so that they shrink over time without blocking today's work.
14. As the owner, I want Swift and CSS held to the limit too, so that the largest files aren't the unchecked ones.
15. As an agent, I want a size failure to name the file, its size and its limit, so that I know what to do.
16. As the owner, I want an exception removed once its file fits, so that the file can't grow back.
17. As an agent, I want tests left out of the limit, so that I don't split a test file only to satisfy a rule.

### Before a push

18. As an agent, I want lint and types run before my push, so that I find a mistake in seconds and not after a CI run.
19. As an agent, I want the full tests left to CI, so that a push stays quick.
20. As an agent in a fresh worktree without installed packages, I want the push to go ahead with a warning, so that a docs change doesn't need an install.
21. As the owner, I want one setup command to install every hook, so that a new clone is set up in one step.
22. As the owner, I want setup to leave a hook I made myself alone, so that nothing of mine is overwritten.
23. As the owner, I want changes to tooling alone not to start Mac jobs or a TestFlight build, so that this work costs little.

### Finding and reading

24. As an agent, I want graph answers to leave out finished specs and tickets, so that a small budget is spent on code.
25. As an agent, I want short rules for reading, so that I search first, read a range and check a diff's size before reading it.
26. As an agent, I want the iPhone index to say which document to read for the change I am making, so that I don't read them all.
27. As an agent, I want each long iPhone document to start with the rules that hold now, so that I can stop early.
28. As an agent, I want history and measurements kept in a separate document, so that I read them only when I need the evidence.
29. As the owner, I want no finding lost when documents are split, so that what was learnt on the phone isn't learnt again.
30. As an agent, I want links in code, docs and tickets to still lead somewhere, so that a moved section can be found.

### Smaller files

31. As an agent, I want the queue player split by responsibility, so that I read only the part I am changing.
32. As a Listener, I want playback, the Manual queue and Sequential playback to work exactly as before, so that the split costs me nothing.
33. As a Listener, I want audio to carry on while my iPhone is locked, so that the riskiest split doesn't break what I use most.
34. As an agent, I want the signed-in app and the iPhone player split by responsibility, so that a change to one concern doesn't load the others.
35. As an agent, I want styles split by screen, so that I read one screen's rules and not 3,700 lines.
36. As a Listener, I want every screen to look the same after the styles are split, so that nothing shifts.
37. As a reviewer, I want each split in its own pull request with no change of behavior, so that I can review it as a move.

### The owner's setup

38. As the owner, I want to know which plugins and connectors this project doesn't use, so that I can turn them off here.
39. As the owner, I want the starting context measured before and after, so that I know what turning them off saved.
40. As the owner, I want a change to client tests alone not to start a TestFlight build, so that a release run always means the app changed.

## Implementation Decisions

### Order

1. **Guardrails**: the rules that already pass, the size limit, the pre-push hook, the graph's ignore file and the reading rules.
2. **Type-aware lint** and its fixes.
3. **iPhone documents.**
4. **File splits**, one pull request each: the queue player, the signed-in app, the iPhone player, then the styles.

The owner's setup doesn't depend on these and can be done at any time. The queue player goes first among the splits because it is read most, although it carries the most risk.

### Lint and types

- `npm run check` stays the one command. CI and the production deploy already run it, so neither needs a new step or a new required check.
- **Import cycles** are an error. A trial found none.
- **`aws-amplify` and its subpaths** may be imported only by the modules that import them today: the client's Amplify, session, first sign-in and configuration adapters, the iPhone's service assembly, the backend's feed store, and the save-book-state handler. **`@capacitor/*`** may be imported only by the native adapters. Tests are exempt. The message names the services interface or the native adapters as the way in.
- **Unused locals and parameters** are errors in the backend's TypeScript configuration. A trial found none.
- **Type-aware lint** turns on three rules: no floating promises, no misused promises, and exhaustive switches. It adds one development dependency, pinned. Its binary is different on each platform, so check the lockfile against the trap described in the iPhone docs.
- **Async handlers passed to JSX attributes are allowed.** React ignores what a handler returns, and those were most of the noise. That leaves 13 findings from the trial's 19.
- **Each finding is fixed for its cause.** `void` is used only once the promise's rejection is known to be handled. At least one finding is a false alarm: the queue screen's list of rows is taken for a list of promises. Where the switch on a change's kind ignores some kinds on purpose, it names them.
- A silenced finding covers one line and gives its reason, as the one in the repo does.

### Size limit

- The limit is **800 lines** for source that isn't a test: TypeScript, CSS and Swift. Tests, fakes and fixtures are exempt.
- Files over it today are listed with their present line count as their ceiling: the styles (3,710), the queue player (1,881), the sample buffer engine (1,302), the streaming PCM source (1,209), the signed-in app (972) and the iPhone player (839).
- It fails when a file passes its limit or ceiling, when a listed file has come to fit within 800, and when a listed file no longer exists. A ceiling isn't lowered automatically. Each split removes its entry or lowers it.
- Raising a ceiling is allowed only with a reason in the pull request. The check can't enforce that; review does.
- It is a small script run as part of `npm run lint`, because the linter doesn't read Swift or CSS. SwiftLint isn't added.
- The services interface (799) and the Amplify services (795) are just under the limit. The next change that adds to one must split it first. That is intended.

### Pre-push hook

- It runs lint and the typecheck, about 18 seconds, and stops the push if either fails. It doesn't run the tests, which take over a minute.
- It checks the working tree, not the exact commits pushed. CI checks those.
- With no packages installed it warns and lets the push go. A push that only deletes a branch runs nothing.
- The existing Graphify setup script installs it beside the refresh hooks, with the same rule: an existing hook that differs is left alone and reported. It must work where the refresh hooks are already installed, and be safe to run again.
- No hook is added to Claude's Edit tool. Agents here often edit through shell scripts, which would bypass it.

### Tooling and releases

- The list of files that don't affect the iPhone build gains `AGENTS.md`, the lint configuration, the graph's ignore file, the setup script, and the size check with its test and list. Without that, those files would start Mac jobs and a TestFlight build. `package.json`, the lockfile and TypeScript configurations stay build inputs.
- Client tests, and the fakes and fixtures only they use, don't count as build inputs either. The Mac jobs run neither. The release of #244 started for an edit to one client test, then failed because GitHub never assigned a Mac runner. No app change was in it, so it isn't run again.

### Graph and reading rules

- The graph ignores `.scratch/`. In a trial this removed the finished specs from a query's results: 7 of 18 before, none after. Tickets are still found by naming the folder in a search.
- `AGENTS.md` gains a few lines: search before reading, read a range of a large file, run a diff's `--stat` before the diff itself, and don't read again what is already in context. It stays short, since every session loads it.

### iPhone documents

- The native audio and downloads documents are split first. Each keeps the rules that hold now, at the top. Dated measurements, evidence, retired findings and past review follow-ups move to a history document beside it.
- Text is moved, not summarized away. A fact may be dropped only if the code or an ADR states it.
- "Proven", "measured" and "not verified" keep their meaning and stay with the claims they qualify.
- The index becomes a table of "if you are changing this, read that", and marks history documents as evidence only.
- Links from code, docs and open tickets are updated. Finished tickets are left as they are, so the original document names stay.

### File splits

- **No behavior, public interface, bridge message, stored format or log line changes.** A bug found on the way gets its own ticket.
- **Queue player**: it stays the one entry point, with its present interface. Responsibilities it already separates move to modules of their own that it owns: finding and choosing the file, recovering from a file that stops, interruptions and lost output, and keeping the place. They are real modules with small interfaces. Extensions in other files that need private state opened up don't count. ADR 2 holds: native code never waits for JavaScript.
- If a responsibility can't be separated without spreading shared state, it stays, and the ceiling is lowered to what was reached. Reaching 800 isn't worth a worse design.
- New Swift files must be added to the Xcode project by hand, as the iPhone docs describe.
- **Signed-in app** and **iPhone player**: each keeps its present exports and hands off whole concerns to new modules.
- **Styles**: one entry file imports a file per screen or shared concern, in today's order. Order decides which rule wins, so it doesn't change.
- The sample buffer engine and the streaming PCM source aren't split here. Their ceilings hold them.

### The owner's setup

- Trimming plugins and connectors is the owner's step (`ready-for-human`). Candidates are Mobbin, Gmail and pstack. Nobody has measured what each costs, so compare a new session's first-call context before and after. Prefer turning them off for this project only.

## Testing Decisions

- A good test here gives a check an input and looks at whether it passes and what it says. It doesn't look at how the check works.
- **No new kind of seam.** Everything is tested through the existing Vitest projects, the existing Swift tests and `npm run check`.
- **Size check** (builds project): run on a made-up tree, covering a file at the limit and over it, a listed file at its ceiling and over it, a listed file that now fits, a listed file that is gone, and an exempt test. Swift and CSS are each covered.
- **Hooks** (builds project): the setup script and the pre-push hook run in a temporary git repository, with stand-ins for `graphify` and `npm`. Cover a first install, a second run, a clone with only the refresh hooks, a foreign hook left alone, lint or types failing, no packages installed, and a branch deletion. Prior art: the release script's tests and the shared git test helper.
- **iPhone build inputs**: extend the existing tests of that filter with the newly listed files and a client test. Show that `package.json`, a native test and a client source file still count.
- **Lint rules** get no permanent tests. The pull request shows each new rule failing on a deliberate violation, then passing with it removed.
- **Promise fixes** that change what happens on a failure get a client test through the app and its fake services. Those that only mark a promise as handled don't.
- **Queue player**: the existing queue player, routing and engine tests pass unedited, except for how the player is built if that must change. They run only on GitHub. A new module gets its own tests only for behavior the player's interface can't reach.
- **Signed-in app and iPhone player**: the existing client tests pass unedited.
- **Styles**: the built stylesheet is the same before and after, byte for byte. Any difference is explained in the pull request.
- **On the iPhone**: after the queue player split, the owner is asked to check listening while locked, moving to the next queued episode while locked, and pausing for an interruption. Follow `docs/iphone/phone-checks.md`.
- **Documents**: every relative link among the changed documents leads to a file that exists.

## Out of Scope

- `noUncheckedIndexedAccess`. It gave hundreds of errors, mostly in tests.
- Rules on complexity or function length, which flag 127 files, and Knip, which takes Amplify's entry points for unused files.
- SwiftLint, a formatter, and Swift 6's language mode.
- Splitting test files, or any file not named above.
- Making the tests or CI faster.
- Splitting other long documents, or tidying finished specs, tickets and screenshots.
- Any change to what the iPhone app does.

## Further Notes

- The figures were measured on 2026-12-22, from Claude transcripts on one machine. They count characters of shell output, not billed tokens, and other agents' sessions aren't in them.
- The rules were tried on a throwaway copy. Lint, types and all tests passed there, on Node 22 and not the pinned Node 24.
- To see whether this worked, repeat the transcript count after about 20 new sessions. Compare characters of source and docs read per session, and context at the first call.
