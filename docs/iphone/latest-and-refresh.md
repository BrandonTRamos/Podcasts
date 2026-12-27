# "Couldn't load the latest episodes", and "Couldn't refresh": the identity pool
**Found on 2026-11-29, from the playback log of build 8.1. The fix hasn't been tried on a phone.**
- **What the log showed**: the app was opened four times in 24 s. On the last two, the Latest query failed with `online: NoSignedUser no-current-user < TooManyRequestsException`. On the last, it failed again 5 s later, in the minute of the owner's screenshot of "Couldn't refresh". The log has no line for a pull. The backend ran none of the 30 refreshes a pull asks for, and AppSync counted no errors.
- **Why**: Amplify gets the identity pool's credentials before each request, and fails the request if it can't. It keeps the identity's ID only in memory, and its calls aren't shared. So after each page load, every request made before the first answer calls `GetId` itself, and a launch makes over 100 requests. The account's quota for `GetId` is 25 a second, and for `GetCredentialsForIdentity` 200 (both read from Service Quotas). Refused calls are tried again, which makes more of them. **That it was `GetId` that was refused is inferred**: the log doesn't name the call, and CloudTrail's event history had neither. The fix removes both.
- **The fix**: `configureAmplify` leaves the identity pool out of what Amplify is given (in both apps, while there were two). Nothing uses its credentials. **No backend change was needed.** Always configure the app through it. Signed builds no longer read the configuration back from the web app's build (ticket 07 of "the iPhone app only"): they fetch the file the deploy publishes.
- **Tested** (`configureAmplify.test.tsx`), with Amplify's own code and a faked limit of 25 `GetId` calls. Without the fix, 25 podcasts are refreshed, and with 26, one fails with the errors in the log. A fake ID token needs an `iss`: without it, Amplify refuses the token itself, which shows the same message for another reason.
- **Any failed request in a pull shows "Check your connection"**, whatever the reason.

## What ticket 05 found first
**The cause wasn't known then.** What was tried, off the phone, on 2026-11-29:
- **The shell's origin is not refused.** Cross-origin preflights from `capacitor://localhost` got the same answers as ones from the web app, from all three services: the data API, `cognito-idp` and `cognito-identity`. The realtime socket was not tried from there.
- **Amplify's own client and our `observeLatestEpisodes` were run against a faked network**, in jsdom and not WebKit. Each case had a process of its own. (In one process, Amplify kept its socket from case to case, so cases after the first didn't test the socket at all.) Each was watched for 3 s, so Amplify's 15 s timeouts were not reached:

| What fails | What the list gets |
| --- | --- |
| The socket never opens, closes at once, or drops | No error. Amplify connects again by itself |
| One network failure, of the query, the credentials or the token refresh | No error. Amplify tries again |
| The socket's connection is refused (401) | The episodes, **then an error from each of the three subscriptions** |
| The identity pool's credentials are refused | **An error. The query is never sent** |
| The network stays down for the credentials, the query or an expired token's refresh | **An error** |

- **The identity pool was the main suspect.** Nothing here uses its credentials, but Amplify fetches them before each request, even for user-pool requests. If that fails, it says that nobody is signed in. They are kept only in memory, so each page load fetches them again: the query and the three subscriptions asked for them four times at once. In the spike, the failures came as a page loaded.
- **In the spike, an error after the episodes arrived also showed the message**, as that screen showed any error. So the message didn't prove that the list hadn't loaded. `withLocalCopy` hides the same error.
- **No fix was made**, as there was nothing to show it would be the right one. Trying again by itself would also hide the reason. It was thought that leaving out the identity pool would be a change to the backend. It isn't (above).

### Distinguishing failures in the playback log

- **Builds since then show the reason**, in the playback log (Settings): `latest loaded from the backend: N episodes` when the backend itself answers, and `latest query failed, online: …` when it doesn't, with the errors behind it, up to six. `query` is the list itself. `new`, `changed` and `deleted` are its subscriptions.
- **No error's own text is in them.** The first version took out what looked like an address, an email or a token. But it can't know every form that a secret takes. In the run below, it left in an identity ID that had been put into a made-up refusal. Now each error gives its name or type, codes for what its message says, and the host's status, all from lists in `latestLog.ts`. A name that isn't listed is `other`, and an error with nothing known is left out. If nothing is known of any, it says `unrecognised`. **If the phone shows either, add what is missing to the lists, and never the text.**
- **How to tell the suspects apart** (run with Amplify's own client and `amplifyServices` in jsdom on 2026-11-29, over a faked network and socket. **Every answer was made up**, so a real one can have other names and codes. Each was a run of its own):

| What fails | What the line says, after `online:` |
| --- | --- |
| The identity pool refuses the credentials | `NoSignedUser no-current-user < NotAuthorizedException`, for the query. A code after it, if any, says why. Those codes are from memory |
| Nothing can be reached for the credentials, **or** to renew an expired session: these look the same | `NoSignedUser no-current-user < NetworkError network-error < TypeError load-failed` |
| Cognito says that the session is over, or nobody is signed in | `NoValidAuthTokens no-federated-jwt` |
| The credentials work, but the query can't reach the data API | `network-error < GraphQLError network-error < NetworkError network-error < TypeError load-failed` |
| The data API refuses the token (401) | It starts with `Unauthorized < GraphQLError Unauthorized < UnauthorizedException status=401` |
| The data API answers, but refuses the query | `not-authorized < Unauthorized not-authorized` |
| The socket's connection is refused | `latest loaded …`, then `new`, `changed` and `deleted` each with `UnauthorizedException connection-failed` |

- The query's own errors used to be lost, as only their messages were kept. `throwIfErrors` now keeps them as its error's `cause`, which nothing else reads.
