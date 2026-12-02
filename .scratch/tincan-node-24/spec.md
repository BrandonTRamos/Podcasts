# TinCan: off Node 22, onto Node 24

Status: ready-for-agent

Tickets: `issues/01` to `issues/03`, a straight chain. See "Order of work".

## Problem Statement

AWS emailed me: Lambda ends support for Node.js 22, and TinCan's backend runs on it.

| Date | What happens |
| --- | --- |
| April 30, 2027 | Node 22 itself reaches end of life |
| May 30, 2027 | Lambda stops patching its Node 22 runtime |
| July 29, 2027 | No new function can be created on Node 22 |
| August 31, 2027 | No existing function on Node 22 can be updated |

Functions keep running after those dates, but unpatched, and from August 31, 2027 I could not deploy a change to one.

What of TinCan's is on Node 22, checked on 2026-12-01 with the command from the email (us-east-1, the only region with any functions):

- **Production** (Amplify app `TinCan`, id `d1s9jkcv1hp6j9`): all nine backend functions (subscribe, unsubscribe, ingest-feed, refresh-feeds, search-podcasts, search-episodes, keep-episode, top-podcasts, stage-download), and one function of Amplify's own, the branch linker.
- **The sandbox** (`amplify-tincan-brandon-sandbox`): three functions, from an older deploy.
- **Everything that runs Node outside Lambda**: the Node version file says 22. My machine, CI, the iPhone app's web build and the production build all read it.

Not affected: Amplify's and the CDK's other own functions (table manager, bucket auto-delete, the branch linker's second function) are already on Node 24, and the bucket deployment one is Python. No function has published versions.

Why they are on 22:

- No backend function names a runtime, so each gets Amplify's default, which is 22. That is true of the installed release and of the latest one (`@aws-amplify/backend-function` 1.19.0).
- The branch linker's runtime is fixed at 22 inside Amplify (`@aws-amplify/backend` 1.25.1, also the latest). No upgrade moves it.

## Solution

Everything of TinCan's that runs Node runs Node 24: my machine, CI, both builds, and every Lambda function in the backend, including Amplify's own and any added later.

Nothing changes in the web app or the iPhone app. I see no difference, except that AWS stops listing TinCan's functions.

Moving to the next Node version later is two edits, and a test fails if only one is made.

## User Stories

1. As the owner, I want TinCan's backend functions on a runtime Lambda supports, so that they keep getting security patches after May 30, 2027.
2. As the owner, I want to stay able to deploy changes to my functions after August 31, 2027, so that I can still fix TinCan.
3. As the owner, I want Amplify's own functions in my backend moved too, so that AWS has nothing of TinCan's left to list.
4. As the owner, I want a function I add later to be on the right runtime without my remembering, so that this does not quietly come back.
5. As the owner, I want my sandbox off Node 22 as well, so that it is not what keeps the notice open.
6. As the owner, I want the tests to run on the Node version the functions run on, so that a green check means something about production.
7. As the owner, I want CI, the production build and the iPhone app's web build on one Node version, so that a build cannot pass in one and fail in another.
8. As the owner, I want that version said in one file for tooling and one place for the backend, with a test holding them equal, so that they cannot drift apart.
9. As the owner, I want the lockfile to stay unchanged by an install under the new npm, so that CI's and the deploy's lockfile check stays meaningful.
10. As the owner, I want the tooling to move before the functions, so that if something breaks I know which half broke it.
11. As the owner, I want the change proven in the sandbox before production, so that a function that cannot start on Node 24 is found there.
12. As the owner, I want a failed production deploy to leave the functions as they were, so that a bad change costs me nothing.
13. As the owner, I want to know how to roll back, so that I can undo it if a function misbehaves after deploying.
14. As the owner, I want listening on the web app and the iPhone app to carry on exactly as before, so that this maintenance costs me nothing as a listener.
15. As the owner, I want the hourly refresh seen to run on Node 24, so that I know the function nobody watches still works.
16. As the owner, I want the result checked against AWS itself after the deploy, with the same command the email gave, so that "done" means AWS agrees.
17. As the owner, I want to be told plainly what is still on Node 22 in my account and belongs to other apps, so that I am not surprised when the reminders continue.
18. As the owner, I want the README to say which Node version TinCan needs and how to move to the next one, so that the next such email takes an hour.
19. As an agent taking a ticket, I want each ticket to say how it is verified and who merges, so that I can finish it without asking.
20. As an agent adding a backend function, I want no runtime to choose, so that I cannot choose wrong.

## Implementation Decisions

**Node 24, not 26.**

- Amplify's function definition accepts 18, 20, 22 and 24 only.
- Every tool in the lockfile already allows 24 (Vite, Vitest, Capacitor's CLI, the Amplify CLI, the CDK). `@types/node` is already at 24.
- Node 26 became the long-term-support line in October 2026 and its Lambda runtime is weeks old. See "Further Notes".
- Lambda supports Node 24 until April 30, 2028 (AWS's forecast).

**Tooling first, functions second.** Two changes, two deploys. The first moves what builds and tests the code. The second moves what runs it.

**The tooling's version** is the Node version file, which holds the major version only. Nothing else names one: the workflows and the production build read the file. So ticket 01 is that file, the lockfile, and whatever the new Node or npm shows up.

- Node 24 ships npm 11. The lockfile is remade by it, and must then survive `npm ci` unchanged, as CI and the deploy both check.
- The lockfile repair script reaches into npm's own code. Check that it still works under npm 11, or that npm 11 no longer needs it.
- The Node version file is one of the backend's deploy inputs, so a signed iPhone build from that commit waits for production to be that commit. That is the existing rule working, not a new step.

**The backend's version is one rule over the whole backend, not a setting on each function.**

- A new module holds the backend's Node version and one function. The backend definition calls it once.
- At synthesis, every Lambda function in the backend whose runtime is a Node.js one older than the backend's version is raised to it. This reaches nested stacks, and functions made after the call.
- A function already on that version or a newer one is left alone. So is one on another language. Nothing is ever lowered.
- It covers our nine functions, Amplify's branch linker, and anything added later, by us or by Amplify.
- Function definitions name no runtime.
- When Amplify's own default catches up, the rule finds nothing to do. It needs no removing.

Why not `runtime: 24` on each function definition, which is Amplify's documented way: it is nine places, a tenth function that leaves it out silently gets 22, and it cannot reach the branch linker at all. The alerts already work this way ("every backend function, including ones added later"), and for the same reason.

One consequence, accepted: Amplify still bundles our functions as if for Node 22, and they run on 24. Code built for an older Node runs on a newer one.

**A test holds the two versions equal**: the Node version file and the backend's version.

**No handler changes are expected.** Every handler is an async function in an ES module and takes no callback (checked 2026-12-01). Lambda's Node 24 runtime dropped callback-style handlers, which does not apply here. That is from AWS's launch announcement as remembered, not re-read while writing this: ticket 02's sandbox deploy is the real check.

**Deploying** is the ordinary pipeline: merge to `main`. CloudFormation changes each function's runtime in place. If the deploy fails, it rolls back and the functions stay on 22. **Rolling back** afterwards is the README's "Roll back to a previous commit".

**The sandbox** is deployed from ticket 02's branch before the pull request is ready. That is both the proof that the functions start on Node 24, and what takes the sandbox off Node 22.

## Testing Decisions

A good test here asserts what a deploy would make, or what a file says, and not how the rule is written.

- **The rule, at the synthesized template.** Build a made-up stack, apply the rule, and read the CloudFormation template. Prior art: the alerts tests, which do exactly this. Cases:
  - a function on Node 22 comes out on Node 24
  - a function on Node 24 is unchanged
  - a function on a newer Node is unchanged
  - a function on another language is unchanged
  - a function in a nested stack is covered
  - a function made after the rule was applied is covered
- **The two versions agree.** One test reads the Node version file and compares it with the backend's version. Prior art: the builds tests, which read the repo's own files.
- **Everything else is the existing suites, run on Node 24, with no assertion changed.** That is the regression check for ticket 01. A test that fails only on Node 24 is a finding: fix the cause, and say so in the pull request.
- **The deployed result is checked against AWS**, by hand, with the email's command: in the sandbox before ticket 02 merges, and in production in ticket 03.

Not tested: synthesizing the real backend inside a test. There is no prior art for it, and it needs Amplify's deploy context. The sandbox deploy covers it.

## Out of Scope

- **The other apps in my AWS account.** Six more Amplify apps have functions on Node 22: Wellbeing-App, Wellbeing-App-2, family-photo-app, Personal-Command-Center (and its sandbox), Andy-Job-Board and Susan-Appointment-Calendar. Each is its own repo. **AWS Health keeps sending reminders until they have moved too**, whatever happens here.
- **Node 26.** See "Further Notes".
- **Upgrading dependencies**, beyond what Node 24 or npm 11 force.
- **Changing the functions' architecture, memory or timeouts.**
- **Any change to what the web app or the iPhone app does.**

## Order of work

1. **01**: builds and tests run on Node 24. Deploys with the functions still on 22.
2. **02**: every function in the backend runs on Node 24. Proven in the sandbox, then deployed.
3. **03**: check with AWS that nothing of TinCan's is left on Node 22.

## Further Notes

- **This comes round again.** Node 24's Lambda runtime is forecast to end on April 30, 2028, so the next email is due around late 2027. By then it is the two edits above.
- **Node 26 on Lambda**: AWS's runtime table lists `nodejs26.x`, supported until April 30, 2029, and the Lambda API in us-east-1 accepted that name on 2026-12-01. The CDK in the lockfile knows it. Amplify's function definition does not. The rule in this spec sets the runtime below Amplify, so it could go to 26 without waiting for Amplify. It was not chosen now, because nothing has run our code on it.
- **Dates are AWS's**, and AWS says they may be deferred. The runtime table is at https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html
- **The email's command**, for one region:

  ```sh
  aws lambda list-functions --region us-east-1 --function-version ALL --output text --query "Functions[?Runtime=='nodejs22.x'].FunctionArn"
  ```

  TinCan's functions are the ones whose names start `amplify-d1s9jkcv1hp6j9-` (production) or `amplify-tincan-` (the sandbox). An ARN holds the account id: keep it out of ticket files and pull requests.

### Decided without discussion

Made on the owner's behalf while writing this. Any of them is cheap to change.

- Node 24 rather than 26.
- The tooling moves as well as the functions, though the email is only about the functions.
- One rule over the backend, in place of a runtime on each function.
- Amplify's branch linker is moved by that rule now, and not left for an Amplify release.
- Two deploys, not one.
- An agent deploys the sandbox in ticket 02, with the AWS credentials on this machine.
- The other six apps are left alone.
