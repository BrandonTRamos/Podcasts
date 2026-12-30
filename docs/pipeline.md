# Pipeline

There is one environment: `main` is production. Development uses the sandbox ([README](../README.md#start-the-sandbox-backend)). Work lands by pull request; nothing is committed to `main` directly.

- **CI** runs on every pull request and push to `main`. [The workflow](../.github/workflows/ci.yml) runs the app checks, offline iPhone layout checks in WebKit, and disposable worker and storage tests in parallel. The required **Lint, typecheck, test** status passes only if all three jobs succeed. Include any new Linux suite in the final job’s dependencies. [The test guide](tests.md#full-checks) covers local commands, media tools and test discovery.
- **CD** (AWS Amplify Hosting, `amplify.yml`): Amplify Hosting is connected to this repo's `main` branch. Every push to `main` (a merged pull request) starts a build that:
  1. runs the same lockfile check, `npm run check` and a trial `npm run build`. If any fails, the build stops and **nothing is deployed**, backend or published site;
  2. deploys the backend (`npx ampx pipeline-deploy`, CloudFormation), which writes `amplify_outputs.json` for this build;
  3. publishes three files, and builds no client to publish: the retirement page (`site/index.html`), production's configuration (`amplify_outputs.json`, as the backend deploy wrote it), and `deployed-commit.txt` (the commit deployed, and the SHA-256 of that configuration; for signed iPhone builds). Failing to write the marker never stops the deploy.

  The same production CDK app includes the [favorite preparation host and worker](../scripts/adSkipping/cloud/README.md). CDK deploys the retained host stack, its versioned software release and the refresh function through the same pipeline. An unchanged worker package stays cached on the stopped instance. Never inject the Codex login into the build.

  The web app is retired (`docs/adr/0003-the-iphone-app-is-the-only-client.md`). Its address shows the retirement page, which says that TinCan is now the iPhone app and loads nothing from anywhere else. On opening, it clears what the web app left in that browser: the service worker's registration and stored shell, the stored downloads, and the local records, sign-in included. Whatever is missing or refused there is passed over. The web app's service worker asks the network first for a page, so a browser that still has the web app stored is shown the page whenever it is online.

  Only `main` is connected. Do not connect other branches or turn on pull-request previews: each connected branch deploys its own backend.

  Build logs: AWS console → Amplify → TinCan → `main` → Deployments.

No secrets or personal details live in the repo; the alert address is an Amplify environment variable (see Alerts). Amplify reaches GitHub through its GitHub App, and builds run as the IAM role `AmplifyBackendDeploy-TinCan` (AWS managed policy `AmplifyBackendDeployFullAccess`).

## Node version

TinCan runs on Node 24, said in two places:

- **`.nvmrc`**, for everything that runs Node outside Lambda: your machine (`nvm use`), CI, the deploy's checks and the iPhone app's build of its web code.
- **`BACKEND_NODE_VERSION`** in `amplify/runtime/runtime.ts`, for every Lambda function in the backend. `amplify/backend.ts` applies it once, as a rule over the whole backend: at synthesis, any function on an older Node is raised to it, Amplify's own included (its branch linker is fixed at Node 22 inside Amplify), and any function added later. No function definition names a runtime, so don't add one.

`amplify/runtime/runtime.test.ts` fails if the two differ.

**Moving to the next version**, when AWS emails that Lambda is ending support for this one: check that Lambda supports the new version (https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html) and that the dependencies allow it, change both places, run `nvm install` and `npm install` (commit the lockfile it leaves), and `npm run check`. Deploy the sandbox (`npx ampx sandbox --once`) and invoke a function there before opening the pull request.

**What is still on an old version**, as AWS sees it (one region; TinCan's functions are only in us-east-1). Production's start `amplify-d1s9jkcv1hp6j9-`, the sandbox's `amplify-tincan-`; the others belong to other apps:

```sh
aws lambda list-functions --region us-east-1 --function-version ALL --output text --query "Functions[?Runtime=='nodejs22.x'].FunctionArn"
```

## Roll back to a previous commit

**Lasting rollback (preferred):** revert the bad commit(s) through a pull request. Merging it redeploys the backend and the published site through the normal, checked pipeline.

```sh
git switch -c revert-<sha> origin/main
git revert <sha>              # a merged PR: git revert -m 1 <merge-sha>
git push -u origin HEAD && gh pr create --fill
```

**Immediate rollback:** redeploy a known-good commit while the revert is reviewed. It runs the same checks, then deploys that commit's backend and publishes its site. The next push to `main` deploys `main` again, so follow up with the revert above.

```sh
APP_ID=d1s9jkcv1hp6j9
aws amplify list-jobs --app-id "$APP_ID" --branch-name main --max-items 10 \
  --query 'jobSummaries[].[jobId,status,commitId,commitMessage]' --output table
aws amplify start-job --app-id "$APP_ID" --branch-name main --job-type RELEASE \
  --commit-id <good-sha> --commit-message "Roll back to <good-sha>"
```

The same is in the console: Amplify → TinCan → `main` → Deployments → pick a successful deployment → **Redeploy this version**.

Rolling back the backend reverts its CloudFormation resources. It does not restore data: if the bad commit removed a table or field, the data in it is gone.
