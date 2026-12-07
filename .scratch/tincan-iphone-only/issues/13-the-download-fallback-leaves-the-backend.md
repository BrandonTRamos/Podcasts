# 13: The download fallback leaves the backend

**What to build:** The backend stops offering to stage a copy of an episode for a browser that a publisher's host turns away. Only the web's downloads ever asked for it, and they are gone. Its function, its table, its bucket and the three AWS packages it alone used are removed, in the sandbox first and then in production. The iPhone app's downloads are unchanged: they never used it. (Spec: "The download fallback leaves the backend"; stories 1, 7, 8, 16.)

**Blocked by:** 12

**Status:** ready-for-agent

**Read first:** the spec's "Implementation Decisions" on the fallback; `amplify/backend.ts`; `amplify/data/resource.ts`; `amplify/downloads/` and its function; `amplify/runtime/runtime.ts` and `amplify/alerts/alerts.ts`, which reach every function by themselves; the Node 24 feature's ticket 02, as prior art for proving a backend change in the sandbox.

- [ ] Confirm first that nothing in the client or in Swift asks for download staging. If anything does, stop and say so
- [ ] Gone from the backend: the staging function, the staging model and its table, the staging bucket with its cross-origin rule and lifecycle rule, and their permissions and settings
- [ ] Gone from the client: the data API's staging call and watch, and their types
- [ ] The three AWS packages that only the fallback used are no longer dependencies, and the lockfile is unchanged by an install afterwards
- [ ] The fallback's tests and its stand-ins are gone. No other backend test changes
- [ ] The Node version rule and the alerts are left as they are. If the rule's branch for functions made as raw resources now has nothing to act on, it stays anyway: the rule is not to need tending
- [ ] The sandbox deploys from this branch (`npx ampx sandbox --once`), using the AWS credentials on this machine. If they don't work, ask the owner, by "Guiding the owner"
- [ ] In the sandbox afterwards, the staging function, table and bucket are gone, and the other functions and tables are as they were. The listing, with no account id, is in this ticket's Comments
- [ ] Whether Amplify deleted the model's table without being told to is recorded in Comments. If it refused, what it needed is recorded, and done the same way for production
- [ ] In the sandbox, a function that only reads (podcast search or top podcasts) is invoked and answers
- [ ] The README's "Offline" no longer describes the download fallback, and the iPhone notes no longer mention the staging bucket
- [ ] The pull request says what merging does: production's staging function, table and bucket are deleted; the bucket empties itself and the table holds only records under a day old, so nothing of the owner's is lost; a failed deploy rolls back and leaves them; the web app can no longer be brought back whole by reverting ticket 07
- [ ] `npm run check` is green
