# 02: Every backend function runs on Node 24

**What to build:** Every Lambda function in TinCan's backend runs on Node 24: our nine, Amplify's branch linker, and any added later, with no runtime to set on each. Proven in the sandbox before the pull request is ready. Merging it deploys it to production. (Spec: "The backend's version is one rule over the whole backend"; stories 1 to 5, 8, 11 to 13, 18, 20.)

**Blocked by:** 01

**Status:** ready-for-agent

**Read first:** the spec, all of it; `amplify/alerts/alerts.ts` and its tests, which are the prior art for both the rule and how to test it; `amplify/backend.ts`.

- [ ] A new backend module holds the backend's Node version, 24, and the rule. The backend definition applies it once
- [ ] At synthesis, every Lambda function whose runtime is a Node.js one older than the backend's version is raised to it. Nested stacks are covered, and so are functions made after the rule is applied
- [ ] A function on that version or a newer one is unchanged. A function on another language is unchanged
- [ ] Tests assert each of those on the synthesized template of a made-up stack, as the alerts tests do
- [ ] A test fails when the Node version file and the backend's version differ
- [ ] No function definition names a runtime
- [ ] The alerts tests' made-up function is no longer on Node 22
- [ ] `npm run check` is green
- [ ] The sandbox deploys from this branch (`npx ampx sandbox --once`), using the AWS credentials on this machine. If they don't work, ask the owner, by "Guiding the owner"
- [ ] In the sandbox, none of TinCan's functions is on `nodejs22.x`: the listing, with each function's runtime and no account id, is in this ticket's Comments
- [ ] In the sandbox, a function that only reads (podcast search or top podcasts) is invoked and answers, and does not fail to start. What was invoked and what came back is in Comments
- [ ] The README has a short section on the Node version: the two places it is said, the test that holds them equal, how to move to the next version, and the command that asks AWS what is still on an old one
- [ ] The pull request says what merging does: production's ten functions change runtime in place; a failed deploy leaves them on 22; undoing it afterwards is the README's "Roll back to a previous commit"; the failure alerts email the owner if a function starts erroring

## Comments
