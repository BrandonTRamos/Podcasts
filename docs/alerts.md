# Alerts

Defined in `amplify/alerts/alerts.ts`, added to the backend at the end of `amplify/backend.ts`, and deployed by the pipeline with the rest of the backend. Both alerts email the owner through one SNS topic (`TinCan alerts`) with one email subscription.

- **Cost**: an AWS Budget emails when the account's actual spend this month passes **5 US dollars**. It watches the whole account, not only TinCan's resources.
- **Failures**: one CloudWatch alarm per backend function emails when it fails **2 or more times within 3 hours** (the function's `Errors` metric, in fixed 3-hour windows, so the hourly refresh failing three runs in a row always alerts). Every function made with `defineFunction` gets one (whether listed in `defineBackend` or only referenced by the data schema), so a function added later is covered with no further change. Amplify's own internal functions are not watched. The email names the function; its logs are in CloudWatch.

Configuration, read when the backend is synthesized (for the pipeline: AWS console → Amplify → TinCan → Hosting → Environment variables (older consoles: App settings → Environment variables), then redeploy `main`):

| Variable | Required | What |
| --- | --- | --- |
| `TINCAN_ALERT_EMAIL` | yes, for the pipeline | Address the alerts go to. Never committed. A pipeline deploy without it fails, so production never runs unwatched. |
| `TINCAN_MONTHLY_BUDGET_USD` | no | Cost alert threshold in US dollars. Default `5`. |

AWS emails a confirmation to `TINCAN_ALERT_EMAIL` after the first deploy that sets it (and again whenever the address changes). Nothing is delivered until the owner clicks **Confirm subscription** in it.

To change the failure threshold, edit `FAILURE_ALERT` (`failures`, `withinHours`) in `amplify/alerts/alerts.ts` and merge.

A sandbox gets no alerts unless `TINCAN_ALERT_EMAIL` is set in the shell that runs `npm run sandbox`; if it is, the sandbox gets its own copy of both alerts (a second budget on the same account).
