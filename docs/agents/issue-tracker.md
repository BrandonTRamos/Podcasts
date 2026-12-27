# Issue tracker: Local Markdown

## Conventions

Each `.scratch/<feature-slug>/` has a `spec.md` and one file per implementation ticket in `issues/<NN>-<slug>.md`, numbered from `01`. Never combine tickets. Put `**Status:**` ([triage labels](triage-labels.md)) and `**Blocked by:**` near the top. Append conversation under `## Comments`. Name `.scratch/` in `rg` to include it.

## When a skill says "publish to the issue tracker"

Create the directory if needed and add the file there.

## When a skill says "fetch the relevant ticket"

Read the referenced file. Resolve numbers within the named feature.

## When the user says "next ticket"

1. Run `git fetch`. Read status from `origin/main`. Find candidates with `git grep -lE '^([*][*])?Status:([*][*])? ready-for-(agent|human)' origin/main -- '.scratch/*/issues/*.md'`. Inspect their blockers on the same ref. Only merged `done` tickets count as complete.
2. Pick the lowest `ready-for-agent` number with every blocker done. Ask which feature if several qualify and none was named. Skip `ready-for-human` and report newly unblocked human work. If none qualifies, list remaining blockers and stop.
3. Check open PRs and local and remote branches for the exact `ticket/<NN>-<slug>` from the filename. A number alone is ambiguous. Also check open integration PRs listing the ticket, since GitHub deletes merged branches. If started, read the ticket and PR there and continue that work. If waiting on the owner, say what for.
4. Work one ticket per session. Stop after it unless the owner asks for another.

## Working a ticket

Branch from `origin/main` as `ticket/<NN>-<slug>`. Never commit to `main`. For iPhone tickets read the [iPhone index](../iphone/README.md) first and [phone checks](../iphone/phone-checks.md) before asking the owner for anything on the phone.

Tick completed acceptance criteria, set `done` and commit the ticket with the code. Push, open `<NN>: <ticket title>` and merge once checks pass and required reviews are complete.

If credentials, console access or a physical device require the owner, stop at that step. Never work around it. If needed to finish, push progress and open a draft PR. Follow [Guiding the owner](#guiding-the-owner), record the result, finish as above and mark the PR ready.

## Exception: an `/implement-spec` run

Only when the owner invokes `/implement-spec`, merge ticket PRs into one `ticket/*` integration branch. List the tickets in its single PR to `main`. For this run alone, a blocker merged there is met. Completion still requires `origin/main`. Merge the integration PR yourself once all tickets are in, review findings resolved and checks passing. Other rules still apply.

## Guiding the owner

- Check files, runs and PRs yourself. Give one action or screen per message and wait. Include exact pasteable text and full paths. A script stage with several steps needs several messages.
- For timed steps or an offline phone only, give one short list and say to read all of it first.
- Never request passwords, keys or signing files in chat. Diagnose failures before asking for a retry and acknowledge our bugs.

## Wayfinding operations

For `/wayfinder`, use `.scratch/<effort>/map.md` with Notes, Decisions-so-far and Fog. Each `issues/NN-<slug>.md` (from `01`) holds a question, `Type:` (`research`, `prototype`, `grilling`, `task`), `Status:` and any `Blocked by: NN, NN`.

Take the first open, unclaimed number whose blockers are all `resolved`. Save `Status: claimed` before work. Append `## Answer`, set `Status: resolved` and add the gist and link to Decisions-so-far.
