# 05: Catch unhandled promises and missed cases

**What to build:** Lint finds a promise nobody handles and a switch that misses a case, and the present findings are dealt with.

**Blocked by:** 02

**Status:** done

**Spec stories:** 7, 8, 9, 10, 11

[Spec](../spec.md)

- [x] Type-aware lint runs in `npm run check` with the spec's three rules. Async handlers in JSX attributes are allowed.
- [x] The new development dependency is pinned, and installs on Linux in CI and in the production deploy with the lockfile unchanged.
- [x] Each of the 13 or so findings is fixed for its cause. `void` is used only where the rejection is known to be handled.
- [x] A silenced finding covers one line and gives its reason.
- [x] The switch on a listening change's kind names the kinds it ignores, and does the same as before.
- [x] A fix that changes what happens on a failure has a client test through the app and its fake services.
- [x] Record under Comments what each finding was, and how much longer lint takes.

## Comments

The linter found 13. None was a lost failure: each promise already handled its own. So no fix changes what happens on a failure, none needed a new test, and no finding is silenced.

| Where | Finding | Fix |
| --- | --- | --- |
| `src/chapterSources.ts` | Finding chapters, not awaited | `void`: a failed source already counts as no chapters |
| `src/QueueScreen.tsx` | The list of rows taken for a list of promises (false alarm: `ReactNode` includes promises) | The rows are typed as elements, which they are |
| `src/Library.test.tsx` | `act` given a callback that returns a value, so it returned a promise | The callback returns nothing |
| `src/useBooks.ts` (3) | An async check for expiry given to three listeners | A plain listener starts it. A failed read already counts as no answer |
| `src/useBookDownloads.ts` | An async change kept as one that returns nothing | Its type says it returns a promise, and both callers use `void`: it catches its own failures and shows them |
| `src/iphoneLog.ts` | An async function returned as a plain one | A plain function starts the async one, which already ignores a failure |
| `src/iphonePlayer.ts` (3) | `takeChanges` given to a timer and to `pagehide` (added and removed) | A plain function starts it. It records a failed read itself |
| `src/iphonePlayer.ts` | The refresh of audiobook places given as a plain function | `void`: it keeps the present places on a failure |
| `src/iphonePlayer.ts` | The switch on a change's kind missed `reached`, `selection` and `sequence` | Named. `default` stays, for a kind only a later version of the app knows |

- **Lint time**: 0.6 s before. 2.6 to 3.3 s after, and up to 12 s with the computer busy. It takes about 1.3 GB of memory.
- **Only the three rules are on.** Type-aware lint also turns on every other such rule in the `correctness` and `suspicious` categories, which gave about 300 more findings. They are off by name in `.oxlintrc.json`. A later version of the linter may add more to that list.
- `src/iphonePlayer.ts` is still 839 lines, its ceiling for ticket 03. Two statements in it were shortened to make room.
- **Lockfile**: `npm install` then the steps in `docs/iphone/capacitor-and-swift.md`. It only gained entries, and `npm ci` leaves it alone.
- **Production deploy**: Amplify's deploy of 9f679c8 (job 141, 2026-12-22) installed it with `npm ci`, left the lockfile unchanged and passed `npm run check`.
