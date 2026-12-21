# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading
- A search of the whole repo leaves `.scratch/` out (`.ignore`), as most of it is finished tickets. To search it, name it: `rg <text> .scratch`

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## When the user says "next ticket"

Each ticket carries a `**Status:**` line and a `**Blocked by:**` line.

- **Next ticket**: scan `.scratch/<feature-slug>/issues/` and take the lowest-numbered file whose status is `ready-for-agent` and whose blockers all have status `done`. If several features have such tickets and the user named none, ask which.
- **Read state from `origin/main`**: a ticket counts as done only when `done` is on `origin/main`, which means its pull request has merged.
- **Already started?** Run `git fetch` first. A ticket waiting for its pull request to merge is still `ready-for-agent` on `origin/main`. So look for an open pull request, or a local or remote branch, named **exactly** `ticket/<NN>-<slug>`, with the slug from the ticket's file name. A number alone proves nothing: earlier features left branches such as `ticket/05-resume-position-and-played-state`. If there is one, read its ticket file and pull request, and carry on from there. If it is only waiting for the owner, say what for. Don't start the ticket again, and don't start the next one unless the owner asks.
- **One ticket per session**: implement that ticket only, then stop. Do not start the following one.
- **Skip `ready-for-human` tickets**: they need the owner. Say when one has become unblocked.
- **If none qualifies**: say so and list what is blocking the remaining tickets. Do not pick a blocked one.
- `done` is a completion state, not a triage label, so it is not listed in `triage-labels.md`.

## Working a ticket

- **Branch**: work on a new branch off `origin/main` named `ticket/<NN>-<slug>`. Never commit to `main`.
- **On completion**: tick the ticket's acceptance criteria, set its status to `done`, and commit the ticket file together with the code.
- **Pull request**: push the branch and open a pull request titled `<NN>: <ticket title>`. Merge it yourself once its checks pass and any required review is complete. Merging is what makes the ticket done.
- **Human steps**: when a step needs the owner (credentials, console access, a physical device), stop and say exactly what is needed. Do not work around it. If it is needed to finish the ticket, push what is done and open the pull request as a draft. Once the owner has done it, record the result, finish the ticket as above and mark the pull request ready. Follow "Guiding the owner".
- **iPhone tickets**: read `docs/iphone/README.md` before starting, and `docs/iphone/phone-checks.md` before asking for anything on the iPhone.

## Exception: an `/implement-spec` run

Only when the owner runs `/implement-spec`. Every other rule stands.

- **One integration branch**, also named `ticket/*` (such as `ticket/05-15-iphone-app`). Each ticket's pull request merges into it, and not into `main`. It has one pull request to `main`, which lists its tickets. You merge that one too, once every ticket is in, the review's findings are dealt with and its checks pass.
- **A blocker merged into it counts as met, for that run only.** `done` still means on `origin/main`.
- **Already started?** GitHub deletes a ticket's branch once it has merged there. So before starting any ticket, also look for an open pull request from an integration branch that lists it. If there is one, read the ticket there, and don't start it again.

## Guiding the owner

- **One step per message, then wait for the reply.** A step is one action or one screen: a click, a command, or one form to fill in. Don't list later steps or cover every "if". A whole stage of a script is not one step.
- **The exception**: steps that are timed, or done with the phone offline, go in one short list that says to read all of it first.
- Give the exact text to paste, with full paths. Check for yourself what you can (files, runs, pull requests) instead of asking.
- Never ask for a key, password or signing file in the chat.
- When something goes wrong, find the cause before asking the owner to try again. If it is our bug, say so.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.
