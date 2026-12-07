# 15: Sweep: documents, production and the sizes

**What to build:** The last pass. Every document describes only what exists, production is checked to hold no trace of the download fallback, the one ticket that can no longer happen is closed, and the size of the codebase before and after is reported. No code changes, unless the sweep finds something of the web app's that the earlier tickets missed. (Spec: "Documentation is corrected by the ticket that makes it wrong, with one sweep at the end"; stories 30, 31, 33 to 35, 40.)

**Blocked by:** 13, 14

**Status:** ready-for-agent

**Read first:** the spec, all of it; `README.md`; `CONTEXT.md`; `docs/iphone/README.md` and the notes it links; the pull requests of tickets 07, 11, 12, 13 and 14.

Uses the AWS credentials on this machine, read-only. If they don't work, ask the owner to run the command, by "Guiding the owner".

- [ ] A search of the whole repo for the web app's pieces finds none outside the history of finished tickets and the decision records: the service worker, the manifest, the web's player and downloads, the browser file storage, the kept place, the update banner, download staging, and the build mode. Each hit is removed, or listed in Comments with why it stays
- [ ] The glossary says that the web app and the installed web app are retired, and no entry sets one client against another. Entries the iPhone app still needs are unchanged
- [ ] The README describes one client, one build, the deploy as it now is and the browser look at the screens. Its iPhone section is unchanged except where it named the web build
- [ ] The iPhone notes are true: each passage that mentioned the web build, the staging bucket or how configuration is fetched is corrected. Nothing that identifies the Apple account is added
- [ ] The first spec's ticket 17, the installed web app's manual check, is set to `wontfix`, with a comment that the installed web app and the web app are retired and its last check can't be made
- [ ] The history of finished tickets is otherwise untouched
- [ ] Production is ticket 13's commit or a later one, by the marker at the live address
- [ ] In production, the staging function, table and bucket are gone, and the other functions are as they were. The listing, with no account id, is in Comments
- [ ] The hourly refresh has run without error since ticket 13 deployed, by its CloudWatch invocations and errors
- [ ] Comments hold a table of sizes before this feature and after it: lines of client production code, client tests and test support, backend production code, backend tests, Swift, and scripts and configuration; and the number of client and backend tests. "Before" is the commit before ticket 01
- [ ] Comments say how the result compares with the spec's "Expected size", and name anything the spec expected to go that stayed, with the reason
- [ ] Anything found that is more than a correction to a document becomes a new ticket in this feature. It is not fixed here
- [ ] `npm run check` is green
