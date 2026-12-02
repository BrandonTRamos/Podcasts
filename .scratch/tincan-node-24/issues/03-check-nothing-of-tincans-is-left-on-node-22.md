# 03: Check nothing of TinCan's is left on Node 22

**What to build:** Nothing is built. This checks with AWS that ticket 02 did in production what it did in the sandbox, and records the answer. The pull request holds only this ticket file. (Spec: Testing Decisions, last point; stories 15 to 17.)

**Blocked by:** 02

**Status:** ready-for-agent

**Read first:** the spec's "Further Notes", for the command and for which function names are TinCan's; ticket 02's Comments.

Uses the AWS credentials on this machine, read-only. If they don't work, ask the owner to run the command, by "Guiding the owner".

- [ ] Production is ticket 02's commit or a later one: its deploy succeeded, and the deployed-commit marker on the live web app says so
- [ ] The email's command, run for us-east-1, lists no function of TinCan's, in production or in the sandbox. The listing of TinCan's functions with their runtimes is in Comments, with no account id
- [ ] The hourly refresh has run at least once on Node 24 with no error, by its CloudWatch invocations and errors since the deploy
- [ ] For each of the other functions, Comments say whether it has been invoked since the deploy and whether it errored. One not yet invoked is listed as not yet exercised, and that does not hold up `done`
- [ ] Anything of TinCan's still on Node 22, or erroring on Node 24, becomes a new ticket in this feature. It is not fixed here
- [ ] Comments say what in the account is still on Node 22 and belongs to other apps, so the owner knows why AWS's reminders continue

## Comments
